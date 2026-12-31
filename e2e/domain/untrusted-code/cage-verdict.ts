// What `faff container-check --gate --json` said about the machine the harness is on. faff decides
// whether the machine is an acceptable cage; this file only reads its answer. The answer is believed
// when the exit code and the printed verdict agree: 0 with "pass", or 1 with "fail".

import { Result } from "../../kernel/result.ts";
import type { CageAdmissionError } from "../failure/cage-admission.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { aBoolean, aText } from "../json/shapes.ts";

/** A container engine socket of the host, at one of the paths faff looks at. */
export type HostSocket =
  | { readonly kind: "absent" }
  | { readonly kind: "present"; readonly path: string }
  /** faff could not tell whether the socket is there, and counts that as there. */
  | { readonly kind: "unreadable"; readonly path: string };

export type CageVerdict =
  /** `basis` is the sign of a container faff went by, in faff's own word. */
  | { readonly kind: "admitted"; readonly basis: string }
  | { readonly kind: "refused"; readonly contained: boolean; readonly basis: string; readonly hostSocket: HostSocket };

/** What the check's process left. */
export interface CheckExit {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

const SOURCE = "the answer of faff container-check --gate --json";
const ADMITTED = { code: 0, verdict: "pass" } as const;
const REFUSED = { code: 1, verdict: "fail" } as const;

const parseHostSocket = (fields: JsonFields): Result<HostSocket, ParseError> =>
  Result.struct({ state: fields.required("state", aText), path: fields.optional("path", aText) }).andThen(({ state, path }): Result<HostSocket, ParseError> => {
    const named = path.unwrapOr("a path faff did not name");
    if (state === "absent") return Result.ok({ kind: "absent" });
    if (state === "present") return Result.ok({ kind: "present", path: named });
    if (state === "error") return Result.ok({ kind: "unreadable", path: named });
    return Result.err({ kind: "wrong-type", source: SOURCE, field: "host_socket.state", expected: "present, absent or error" });
  });

export const parseCageVerdict = (exit: CheckExit): Result<CageVerdict, CageAdmissionError> => {
  if (exit.code !== ADMITTED.code && exit.code !== REFUSED.code) return Result.err({ kind: "unexpected-exit", code: exit.code, stderr: exit.stderr });
  return parseDocument(SOURCE, exit.stdout)
    .andThen((fields) =>
      Result.struct({
        verdict: fields.required("verdict", aText),
        contained: fields.required("contained", aBoolean),
        basis: fields.required("basis", aText),
        hostSocket: fields.child("host_socket", parseHostSocket),
      }),
    )
    .mapErr((cause): CageAdmissionError => ({ kind: "verdict-unreadable", cause }))
    .andThen(({ verdict, contained, basis, hostSocket }): Result<CageVerdict, CageAdmissionError> => {
      if (exit.code === ADMITTED.code && verdict === ADMITTED.verdict) return Result.ok({ kind: "admitted", basis });
      if (exit.code === REFUSED.code && verdict === REFUSED.verdict) return Result.ok({ kind: "refused", contained, basis, hostSocket });
      return Result.err({ kind: "verdict-contradicts-exit", verdict, code: exit.code });
    });
};

/** What a refusal found, in words: one clause for each of faff's two criteria that did not hold. */
export const describeRefusal = (refused: Extract<CageVerdict, { readonly kind: "refused" }>): string => {
  const { hostSocket } = refused;
  const notContained = refused.contained ? [] : [`this machine is not confirmed to be a container (${refused.basis})`];
  const socket = hostSocket.kind === "absent" ? [] : [hostSocket.kind === "present" ? `a host engine socket is at ${hostSocket.path}` : `a host engine socket is present or unreadable at ${hostSocket.path}`];
  const found = [...notContained, ...socket];
  return found.length === 0 ? "faff named no criterion that failed" : found.join(", and ");
};

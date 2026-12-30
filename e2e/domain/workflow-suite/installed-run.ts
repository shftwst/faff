// The verdict of an installed run, from the receipts its driver left. The driver's own scorer owns
// the policy (workflow.json); a clean exit or a confident last message earns nothing by itself.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { documentOf } from "../json/document-value.ts";
import { parseJson } from "../json/parse.ts";
import { describeParseError } from "../json/parse-error.ts";
import { type JsonObject, type Shape, aText, aTextList, anInteger, anObject } from "../json/shapes.ts";
import type { Verdict } from "../scoring/check.ts";
import type { CaseOutcome, CaseStatus, InstalledFigures } from "./case-outcome.ts";
import { incomplete } from "./case-outcome.ts";

/** What a finished installed run left behind. A receipt that was not written is Nothing. */
export interface InstalledReceipts {
  readonly exitCode: number;
  readonly invocation: Maybe<string>;
  readonly workflow: Maybe<string>;
  readonly score: Maybe<string>;
  readonly session: Maybe<string>;
  readonly responses: Maybe<string>;
}

const objectIn = (name: string, text: string): Result<JsonObject, string> =>
  parseJson(name, text)
    .mapErr(describeParseError)
    .andThen((json) => anObject.narrow(json).toResult(() => `${name} is not an object`));

const required = (name: string, text: Maybe<string>): Result<JsonObject, string> => text.toResult(() => `${name} is missing`).andThen((found) => objectIn(name, found));

const isSet = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.length > 0;
  return anObject.narrow(value).match({ some: (object) => Object.keys(object).length > 0, nothing: () => Boolean(value) });
};

const VERDICTS: readonly Verdict[] = ["passed", "failed", "unscorable"];

/**
 * The scorer's verdict, which tells a run that failed from one that could not be scored. A driver
 * from before the verdict was written left only `pass`, and then this is Nothing.
 */
const scorerVerdict = (workflow: JsonObject): Result<Maybe<Verdict>, string> =>
  Maybe.fromNullable(workflow["verdict"]).match({
    nothing: () => Result.ok(Maybe.nothing()),
    some: (written) => Maybe.fromNullable(VERDICTS.find((verdict) => verdict === written)).map((verdict) => Maybe.some(verdict)).toResult(() => `workflow.json: verdict is not one of ${VERDICTS.join(", ")}`),
  });

const couldNotScore = (workflow: JsonObject): string => {
  const gates = aTextList.narrow(workflow["could_not_score"]).unwrapOr([]);
  return gates.length === 0 ? "the run" : gates.join(", ");
};

const policyVerdict = (receipts: InstalledReceipts): { readonly status: CaseStatus; readonly detail: string } => {
  const read = Result.struct({
    invocation: required("invocation.json", receipts.invocation),
    workflow: required("workflow.json", receipts.workflow),
    score: required("score.json", receipts.score),
  });
  if (read.isErr()) return { status: "incomplete", detail: `the installed run's receipts cannot be read: ${read.error}` };
  const { invocation, workflow, score } = read.value;
  if (isSet(invocation["kept_files_unsafe"])) {
    return { status: "incomplete", detail: "the driver found the artefacts folder unsafe to keep; read invocation.json for the reason, then delete the folder" };
  }
  if (invocation["installed"] !== true || invocation["terminal"] !== true || isSet(invocation["error"]) || invocation["returncode"] !== 0) {
    return { status: "incomplete", detail: "installation, provider or process did not complete; inspect invocation.json" };
  }
  const checks = anObject.narrow(workflow["checks"]).map((object) => Object.values(object));
  if (checks.isNothing() || checks.value.length === 0 || checks.value.some((value) => typeof value !== "boolean")) {
    return { status: "incomplete", detail: "workflow.json holds no well-formed checks" };
  }
  if (anObject.narrow(score["assertions"]).filter((assertions) => Object.keys(assertions).length > 0).isNothing()) {
    return { status: "incomplete", detail: "score.json holds no assertions" };
  }
  const verdict = scorerVerdict(workflow);
  if (verdict.isErr()) return { status: "incomplete", detail: verdict.error };
  const scored = verdict.value.unwrapOr(workflow["pass"] === true ? "passed" : "failed");
  if (scored === "unscorable") {
    return { status: "incomplete", detail: `the installed run's scorer could not score ${couldNotScore(workflow)}: the evidence was missing or malformed; inspect score.json` };
  }
  if ((scored === "passed") !== (workflow["pass"] === true)) {
    return { status: "incomplete", detail: `workflow.json contradicts itself: verdict is ${scored} and pass is ${scored === "passed" ? "not true" : "true"}` };
  }
  if (workflow["pass"] !== true || checks.value.some((value) => value !== true) || receipts.exitCode !== 0) {
    return { status: "fail", detail: "the installed workflow missed its artefact or behaviour assertions; inspect workflow.json" };
  }
  return { status: "pass", detail: "the installed run's own scorer passed every check" };
};

/** A field that may be absent, but must have the right shape when it is there. */
const optionalField = <T>(source: string, object: JsonObject, name: string, shape: Shape<T>): Result<Maybe<T>, string> =>
  Maybe.fromNullable(object[name]).match({
    nothing: () => Result.ok(Maybe.nothing()),
    some: (value) => shape.narrow(value).map((narrowed) => Maybe.some(narrowed)).toResult(() => `${source}: ${name} is not ${shape.expected}`),
  });

const sessionFigures = (text: string): Result<Pick<InstalledFigures, "usage" | "turns">, string> =>
  objectIn("session.json", text).andThen((session) =>
    Result.struct({
      usage: optionalField("session.json", session, "usage", anObject).map((usage) => usage.map(documentOf)),
      turns: optionalField("session.json", session, "turns", anInteger),
    }),
  );

const responseIdOf = (line: string, index: number): Result<Maybe<string>, string> => {
  const source = `responses.jsonl line ${index + 1}`;
  return objectIn(source, line).andThen((row) => optionalField(source, row, "response", aText));
};

const observedResponses = (text: string): Result<number, string> => {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  return Result.all(lines.map(responseIdOf)).map((ids) => new Set(Maybe.values(ids).filter((id) => id !== "")).size);
};

type SessionFigures = Pick<InstalledFigures, "usage" | "turns">;

const NO_SESSION: SessionFigures = { usage: Maybe.nothing(), turns: Maybe.nothing() };

const figuresOf = (receipts: InstalledReceipts): Result<InstalledFigures, string> => {
  const session: Result<SessionFigures, string> = receipts.session.match({ some: sessionFigures, nothing: () => Result.ok(NO_SESSION) });
  const observed: Result<Maybe<number>, string> = receipts.responses.match({
    some: (text) => observedResponses(text).map((count) => Maybe.some(count)),
    nothing: () => Result.ok(Maybe.nothing()),
  });
  return session.andThen((figures) => observed.map((observedCount) => ({ ...figures, observedResponses: observedCount })));
};

/**
 * Fixed from the Python, where a session or response receipt that could not be read escaped after
 * the verdict was set and left a pass in place. Here a pass needs every receipt that is present to
 * be readable. A failure stays a failure: it does not depend on the usage records.
 */
export const judgeInstalledRun = (receipts: InstalledReceipts): CaseOutcome => {
  const verdict = policyVerdict(receipts);
  return figuresOf(receipts).match({
    ok: (figures): CaseOutcome => ({ ...verdict, tests: Maybe.nothing(), installed: Maybe.some(figures) }),
    err: (reason): CaseOutcome =>
      verdict.status === "pass"
        ? incomplete(`${verdict.detail}, but a receipt it left is malformed: ${reason}`)
        : { ...verdict, detail: `${verdict.detail}; also, ${reason}`, tests: Maybe.nothing(), installed: Maybe.nothing() },
  });
};


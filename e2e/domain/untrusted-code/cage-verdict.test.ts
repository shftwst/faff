import assert from "node:assert/strict";
import { test } from "node:test";
import { describeCageAdmissionError } from "../failure/cage-admission.ts";
import { type CheckExit, describeRefusal, parseCageVerdict } from "./cage-verdict.ts";

const answer = (code: number, document: unknown): CheckExit => ({ code, stdout: `${JSON.stringify(document)}\n`, stderr: "" });
const PASS = { verdict: "pass", contained: true, basis: "dockerenv", host_socket: { present: false, path: null, state: "absent" }, criteria: { contained: true, no_host_socket: true } };
const BARE = { verdict: "fail", contained: false, basis: "no-signal", host_socket: { present: false, path: null, state: "absent" } };
const WITH_SOCKET = { verdict: "fail", contained: true, basis: "dockerenv", host_socket: { present: true, path: "/var/run/docker.sock", state: "present" } };
const UNREADABLE = { verdict: "fail", contained: true, basis: "containerenv", host_socket: { present: false, path: "/run/docker.sock", state: "error" } };

const read = (exit: CheckExit): unknown => parseCageVerdict(exit).match({ ok: (verdict): unknown => verdict, err: (error): unknown => `no verdict: ${describeCageAdmissionError(error)}` });

test("exit 0 with a printed pass is an admitted cage, with faff's basis", () => {
  assert.deepEqual(read(answer(0, PASS)), { kind: "admitted", basis: "dockerenv" });
});

test("exit 1 with a printed fail is a refusal that keeps what faff found", () => {
  assert.deepEqual(read(answer(1, BARE)), { kind: "refused", contained: false, basis: "no-signal", hostSocket: { kind: "absent" } });
  assert.deepEqual(read(answer(1, WITH_SOCKET)), { kind: "refused", contained: true, basis: "dockerenv", hostSocket: { kind: "present", path: "/var/run/docker.sock" } });
  assert.deepEqual(read(answer(1, UNREADABLE)), { kind: "refused", contained: true, basis: "containerenv", hostSocket: { kind: "unreadable", path: "/run/docker.sock" } });
});

test("anything else is no verdict, and says why", () => {
  assert.equal(read({ code: 2, stdout: "", stderr: "usage: faff container-check [--json] [--gate]\n" }), "no verdict: it exited with 2 (usage: faff container-check [--json] [--gate])");
  assert.match(String(read({ code: 0, stdout: "", stderr: "" })), /^no verdict: the answer of faff container-check --gate --json is not JSON \(/);
  assert.match(String(read({ code: 1, stdout: "Error: Cannot find module", stderr: "" })), /^no verdict: .* is not JSON/);
  assert.equal(read(answer(0, { verdict: "pass" })), "no verdict: the answer of faff container-check --gate --json has no contained");
  assert.equal(read(answer(1, { ...BARE, host_socket: { state: "maybe" } })), "no verdict: the answer of faff container-check --gate --json: host_socket.state is not present, absent or error");
  // A pass that exits 1, or a fail that exits 0, is believed in neither direction.
  assert.equal(read(answer(1, PASS)), 'no verdict: it printed the verdict "pass" and exited with 1');
  assert.equal(read(answer(0, BARE)), 'no verdict: it printed the verdict "fail" and exited with 0');
});

test("a refusal is described by each criterion that did not hold", () => {
  const described = (document: unknown): string => parseCageVerdict(answer(1, document)).match({ ok: (verdict) => (verdict.kind === "refused" ? describeRefusal(verdict) : "admitted"), err: describeCageAdmissionError });
  assert.equal(described(BARE), "this machine is not confirmed to be a container (no-signal)");
  assert.equal(described(WITH_SOCKET), "a host engine socket is at /var/run/docker.sock");
  assert.equal(described({ ...WITH_SOCKET, contained: false, basis: "no-signal" }), "this machine is not confirmed to be a container (no-signal), and a host engine socket is at /var/run/docker.sock");
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { contains, equals, exactly, exits, faff, field, fileJson, fileLines, fileText, itemsWhere, matches, prints, stdout, textThat, withEnv, withFault, withStdin } from "./build.ts";
import { journeyEnvironment } from "./environment.ts";
import { fillAction, fillExpectations, fillRunStep, placesOf, withPlace } from "./places.ts";

const PLACES = withPlace(placesOf("/j/one", "/checkout/plugin"), "tip", "abc123");

test("every journey has its folder, repository, runs folder, origin, home and the plugin under test", () => {
  assert.deepEqual(Object.fromEntries(placesOf("/j/one", "/checkout/plugin")), {
    folder: "/j/one",
    repo: "/j/one/repo",
    runs: "/j/one/repo/.faff/runs",
    origin: "/j/one/origin.git",
    home: "/j/one/home",
    plugin: "/checkout/plugin",
  });
});

test("the placeholders of a run step are filled in its arguments, environment, input, folder, fault and checks, and not in a claim or a pattern", () => {
  const step = withFault(
    withStdin(
      withEnv(
        faff("gate at {tip}", ["merge-gate", "--run-dir", "{runs}/r1", "--head={tip}"], [
          exits("the gate at {tip} answers", 0),
          stdout("it names the head", contains("head {tip}")),
          stdout("a pattern keeps its braces", matches("^[0-9a-f]{40}$")),
          prints("the head is printed", "heads.{tip}", equals({ sha: "{tip}", at: ["{repo}"] })),
          fileJson("the record names the head", "{runs}/r1/merge-record.json", "head_sha", equals("{tip}")),
          fileText("the skill is read", "{plugin}/skills/x/SKILL.md", contains("{runs}")),
          fileLines("an event names the head", "{runs}/r1/events.jsonl", [field("data.head", equals("{tip}"))], exactly(1)),
          fileJson("a call names the head", "{folder}/forge.json", "calls", itemsWhere([field("endpoint", textThat(contains("ref={tip}")))], exactly(1))),
        ]),
        { FAFF_RUN_DIR: "{runs}/r1" },
      ),
      '{"head":"{tip}"}',
    ),
    { kind: "stop-at-write", pathEndsWith: "{runs}/r1/events.jsonl", occurrence: 1, when: "after" },
  );

  const filled = fillRunStep({ ...step, cwd: "{repo}/sub" }, PLACES);

  assert.deepEqual(filled.unknown, []);
  assert.equal(filled.value.name, "gate at {tip}");
  assert.deepEqual(filled.value.args, ["merge-gate", "--run-dir", "/j/one/repo/.faff/runs/r1", "--head=abc123"]);
  assert.deepEqual(filled.value.env, { FAFF_RUN_DIR: "/j/one/repo/.faff/runs/r1" });
  assert.deepEqual(filled.value.stdin, Maybe.some('{"head":"abc123"}'));
  assert.equal(filled.value.cwd, "/j/one/repo/sub");
  assert.deepEqual(filled.value.injection, Maybe.some({ kind: "stop-at-write", pathEndsWith: "/j/one/repo/.faff/runs/r1/events.jsonl", occurrence: 1, when: "after" }));
  assert.deepEqual(filled.value.expect, [
    exits("the gate at {tip} answers", 0),
    stdout("it names the head", contains("head abc123")),
    stdout("a pattern keeps its braces", matches("^[0-9a-f]{40}$")),
    prints("the head is printed", "heads.abc123", equals({ sha: "abc123", at: ["/j/one/repo"] })),
    fileJson("the record names the head", "/j/one/repo/.faff/runs/r1/merge-record.json", "head_sha", equals("abc123")),
    fileText("the skill is read", "/checkout/plugin/skills/x/SKILL.md", contains("/j/one/repo/.faff/runs")),
    fileLines("an event names the head", "/j/one/repo/.faff/runs/r1/events.jsonl", [field("data.head", equals("abc123"))], exactly(1)),
    fileJson("a call names the head", "/j/one/forge.json", "calls", itemsWhere([field("endpoint", textThat(contains("ref=abc123")))], exactly(1))),
  ]);
});

test("a value that was filled in is not read again for placeholders, and JSON braces are left alone", () => {
  const places = withPlace(PLACES, "manifest", '{"members":{"repo":"{repo}"}}');
  assert.deepEqual(fillRunStep(withStdin(faff("x", [], []), "{manifest}"), places).value.stdin, Maybe.some('{"members":{"repo":"{repo}"}}'));
  const json = fillRunStep(withStdin(faff("x", [], []), '{"all_verified":true,"a":{}}'), PLACES);
  assert.deepEqual(json.value.stdin, Maybe.some('{"all_verified":true,"a":{}}'));
  assert.deepEqual(json.unknown, []);
});

test("a name nothing answers to is left as it is and listed", () => {
  const filled = fillRunStep(faff("x", ["--comment-id", "{comment}", "{repo}", "{digest}"], []), PLACES);
  assert.deepEqual(filled.value.args, ["--comment-id", "{comment}", "/j/one/repo", "{digest}"]);
  assert.deepEqual(filled.unknown, ["comment", "digest"]);
  assert.deepEqual(fillExpectations([fileJson("x", "{nowhere}/a.json", "a", equals("{tip}"))], PLACES).unknown, ["nowhere"]);
});

test("the placeholders of each kind of world action are filled", () => {
  const filled = (action: Parameters<typeof fillAction>[0]) => fillAction(action, PLACES).value;
  assert.deepEqual(filled({ kind: "write-file", path: "{repo}/a", text: "at {tip}" }), { kind: "write-file", path: "/j/one/repo/a", text: "at abc123" });
  assert.deepEqual(filled({ kind: "remove-file", path: "{runs}/r1/heartbeat" }), { kind: "remove-file", path: "/j/one/repo/.faff/runs/r1/heartbeat" });
  assert.deepEqual(filled({ kind: "set-json", path: "{runs}/l.json", field: ["head"], value: ["{tip}"] }), { kind: "set-json", path: "/j/one/repo/.faff/runs/l.json", field: ["head"], value: ["abc123"] });
  assert.deepEqual(filled({ kind: "set-modified-time", path: "{runs}/r1", at: "2026-12-20T01:00:00Z" }), { kind: "set-modified-time", path: "/j/one/repo/.faff/runs/r1", at: "2026-12-20T01:00:00Z" });
  assert.deepEqual(filled({ kind: "replace-with-folder", path: "{repo}/a" }), { kind: "replace-with-folder", path: "/j/one/repo/a" });
  assert.deepEqual(filled({ kind: "make-unreadable", path: "{repo}/a" }), { kind: "make-unreadable", path: "/j/one/repo/a" });
  assert.deepEqual(filled({ kind: "run", program: "git", args: ["update-ref", "refs/heads/main", "{tip}"], cwd: "{repo}", capture: Maybe.nothing() }), {
    kind: "run",
    program: "git",
    args: ["update-ref", "refs/heads/main", "abc123"],
    cwd: "/j/one/repo",
    capture: Maybe.nothing(),
  });
  assert.deepEqual(filled({ kind: "tracker-call", tool: "create_comment", arguments: { issueId: "KIT-1", body: "head {tip}" }, capture: Maybe.some("comment") }), {
    kind: "tracker-call",
    tool: "create_comment",
    arguments: { issueId: "KIT-1", body: "head abc123" },
    capture: Maybe.some("comment"),
  });
});

test("a journey's programs get an environment built from nothing: the journey's own home, its bin folder first on the PATH, and no setting of the operator's git", () => {
  const environment = journeyEnvironment("/j/one", "/usr/bin:/bin", ["/j/one/faults/step-2/bin"]);
  assert.equal(environment.get("PATH"), "/j/one/faults/step-2/bin:/j/one/bin:/usr/bin:/bin");
  assert.equal(environment.get("HOME"), "/j/one/home");
  assert.equal(environment.get("TMPDIR"), "/j/one/tmp");
  assert.equal(environment.get("QUAL_ARM"), "/j/one");
  assert.equal(environment.get("GIT_CONFIG_GLOBAL"), "/dev/null");
  assert.equal(environment.get("GIT_AUTHOR_NAME"), "Qualification");
  assert.deepEqual([...environment.keys()].filter((name) => name.startsWith("FAFF_")), ["FAFF_WORKTREE_ROOT"]);
});

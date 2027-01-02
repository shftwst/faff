// Run by test/case-start-helper.test.mjs; not a test file for the suite.
import { test } from "node:test";
import { registerCaseStart } from "../../helpers/case-start.mjs";

registerCaseStart(import.meta.url);

test("first\r\ncase", () => {});
test("second case writes to stderr", () => { process.stderr.write("body\n"); });

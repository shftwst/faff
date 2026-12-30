import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const CLI = fileURLToPath(new URL("../../plugin/skills/faff/bin/faff", import.meta.url));

export function dockerGate() {
  const available = spawnSync("docker", ["info"], { stdio: "ignore", timeout: 30000 }).status === 0;
  // The required rootless job must fail its Docker assertions if the daemon goes away.
  return { DOCKER: available, skipIntegration: available || process.env.FAFF_REQUIRE_DOCKER ? false : "docker unavailable" };
}

export function run(cwd, args, input) {
  try {
    const out = execFileSync("node", [CLI, ...args], { cwd, encoding: "utf8", input: input ?? "" });
    return { code: 0, out: out.trim(), err: "" };
  } catch (e) {
    return { code: e.status ?? 1, out: (e.stdout ?? "").toString().trim(), err: (e.stderr ?? "").toString().trim() };
  }
}

export function tmp() { return mkdtempSync(join(tmpdir(), "faff270-")); }
export function writeProfile(dir, obj) {
  const p = join(dir, "profile.json");
  writeFileSync(p, JSON.stringify(obj));
  return p;
}
// compose-gen --profile P --out OUT --project NAME → parsed ProvisionPlan
export function composeGen(dir, profile, project = "demo") {
  const p = writeProfile(dir, profile);
  const out = join(dir, "dc.yml");
  const r = run(dir, ["env", "compose-gen", "--profile", p, "--out", out, "--project", project]);
  return { r, plan: r.code === 0 ? JSON.parse(r.out) : null, out };
}

// Optional per-worktree memoization of static analysis. Never cache a test
// result. The graph and selection are assembled again on every invocation.
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";

const digest = text => createHash("sha256").update(text).digest("hex");

function load(path, version) {
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.uid !== process.getuid() || (st.mode & 0o077) || st.size > 8 << 20) return;
    const data = readFileSync(path, "utf8");
    const body = data.slice(65);
    if (data.slice(0, 64) === digest(body)) {
      const stored = JSON.parse(body);
      if (stored.version === version) return new Map(stored.entries);
    }
  } catch {
    // A missing, corrupt or unreadable cache is a cold start.
  }
  return new Map();
}

export function syntaxCache(path, files, compiler, cliSource, nodeVersion = process.version) {
  if (!path) return;
  const rules = ["affected-graph", "affected-inputs", "affected-cache"].map(name =>
    digest(readFileSync(new URL("./" + name + ".mjs", import.meta.url))));
  const nodeMajor = nodeVersion.split(".")[0];
  const version = digest(JSON.stringify([nodeMajor, compiler, rules, cliSource, [...files].sort()]));
  const entries = load(path, version);
  if (!entries) return;
  let dirty = false;
  return {
    get(file, text, analyse) {
      const hash = digest(text);
      const entry = entries.get(file);
      if (entry?.hash === hash) return entry.edges;
      const edges = analyse(file, text);
      entries.set(file, { hash, edges });
      dirty = true;
      return edges;
    },
    save() {
      if (!dirty) return;
      const temp = path + "." + randomUUID();
      try {
        const body = JSON.stringify({ version, entries: [...entries] });
        writeFileSync(temp, digest(body) + "\n" + body, { flag: "wx", mode: 0o600 });
        renameSync(temp, path);
      } catch {
        try { unlinkSync(temp); } catch {} // Read-only checkouts work without memoization.
      }
    },
  };
}

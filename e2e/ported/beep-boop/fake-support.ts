// Helpers shared by the fake tracker, the fake forge and the delivery fixture.
import { linkSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, extname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";

export type Obj = Record<string, any>;

/** An expected failure whose message is sent back to the caller as the error text. */
export class ValueError extends Error {}

export function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** True when the module at `url` is the script Node was started with, also through a linked path. */
export function is_main(url: string): boolean {
  const script = process.argv[1];
  if (!script) return false;
  const file = fileURLToPath(url);
  if (script === file) return true;
  try {
    return realpathSync(script) === realpathSync(file);
  } catch {
    return false;
  }
}

/** Python's `str(KeyError(key))`, which is the text the Python fakes sent for a missing key. */
export function key_error(key: string): ValueError {
  const quote = key.includes("'") && !key.includes('"') ? '"' : "'";
  return new ValueError(quote + key.replaceAll("\\", "\\\\") + quote);
}

/** `Path.with_suffix`: replace the last extension. */
export function with_suffix(path: string, suffix: string): string {
  const name = basename(path);
  return join(dirname(path), name.slice(0, name.length - extname(name).length) + suffix);
}

/** `shlex.quote`. */
export function shlex_quote(text: string): string {
  if (text && !/[^\w@%+=:,./-]/.test(text)) return text;
  return "'" + text.replaceAll("'", "'\"'\"'") + "'";
}

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Run `fn` while holding an exclusive lock file. Node has no `flock`, so the lock is a file that
 * holds the owner's process id, made with an atomic hard link. A lock whose owner is gone is removed.
 */
export function with_lock<T>(path: string, fn: () => T): T {
  const mine = `${path}.${process.pid}`;
  writeFileSync(mine, String(process.pid));
  try {
    for (;;) {
      try {
        linkSync(mine, path);
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      }
      let owner = NaN;
      try {
        owner = Number(readFileSync(path, "utf8").trim() || NaN);
      } catch {
        continue;
      }
      if (Number.isInteger(owner) && alive(owner)) sleep(20);
      else rmSync(path, { force: true });
    }
  } finally {
    rmSync(mine, { force: true });
  }
  try {
    return fn();
  } finally {
    rmSync(path, { force: true });
  }
}

// FAFF-1500: run a command with a pseudo-terminal as its standard input, output and error, so a command that
// requires a terminal (`process.stdin.isTTY`) can be driven from a test. Python's pty module does the work and
// is present on the CI image and on a developer's machine; callers skip when ptyAvailable() is false.
// The terminal merges standard output and error, so a result carries one `output` string.
import { spawnSync } from "node:child_process";

const DRIVER = `
import os, pty, sys
cwd = sys.argv[1]
argv = sys.argv[2:]
pid, fd = pty.fork()
if pid == 0:
    os.chdir(cwd)
    os.execvp(argv[0], argv)
out = b""
while True:
    try:
        data = os.read(fd, 4096)
    except OSError:
        break
    if not data:
        break
    out += data
_, status = os.waitpid(pid, 0)
sys.stdout.buffer.write(out)
sys.exit(os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status))
`;

export function runInTerminal(argv, { cwd, env = process.env } = {}) {
  const r = spawnSync("python3", ["-c", DRIVER, cwd ?? process.cwd(), ...argv], { env, encoding: "utf8" });
  return { code: r.status, output: (r.stdout ?? "").replace(/\r\n/g, "\n"), error: r.error };
}

let available = null;

export function ptyAvailable() {
  if (available === null) {
    const probe = runInTerminal([process.execPath, "-e", "process.exit(process.stdin.isTTY === true ? 0 : 7)"]);
    available = probe.error === undefined && probe.code === 0;
  }
  return available;
}

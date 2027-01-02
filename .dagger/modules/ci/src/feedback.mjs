export function linuxPlatform(value) {
  if (value !== "linux/amd64" && value !== "linux/arm64") {
    throw new Error("Choose linux/amd64 or linux/arm64")
  }
  return value
}

export function selected(paths) {
  if (!paths.length) throw new Error("Name at least one test file")
  for (const path of paths) {
    if (!/^test\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+[.]test[.]mjs$/.test(path)) {
      throw new Error("Expected a repository-relative test/*.test.mjs path")
    }
  }
  return [...new Set(paths)].sort()
}

// Node reports an empty file as one passing subtest named after the file.
export function totals(tap, path) {
  const matches = [...tap.matchAll(/^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$/gm)]
  const counts = Object.fromEntries(matches.map(([, key, count]) => [key, Number(count)]))
  if (matches.length !== 6 || Object.keys(counts).length !== 6 ||
      counts.fail !== 0 || counts.cancelled !== 0 ||
      counts.tests !== counts.pass + counts.skipped + counts.todo) {
    throw new Error("Invalid TAP summary from " + path)
  }
  // Node 20 uses an absolute name, Node 24 a repository-relative one.
  const empty = counts.tests === 1 && [path, "/repo/" + path].some(name =>
    tap.includes("# Subtest: " + name + "\n")
  )
  return { ...counts, pass: empty ? 0 : counts.pass }
}

export function focusedResult(path, committed, rebuilt) {
  const rows = [totals(committed, path), totals(rebuilt, path)]
  if (rows.every(row => row.pass === 0)) throw new Error("No passing tests on either Node version in " + path)
  return [path, ...rows.map((r, i) =>
    "  Node " + [20, 24][i] + ": " + r.pass + " passed, " + r.skipped + " skipped, " + r.todo + " todo"
  )].join("\n")
}

export async function focusedFiles(files, run) {
  const rows = []
  for (let i = 0; i < files.length; i += 3) {
    rows.push(...await Promise.all(files.slice(i, i + 3).map(path => run(path))))
  }
  return rows
}

export const shards = ["1", "2", "3", "4"]

// Keep the diagnostic shards independently cacheable on small engines.
export async function serialSuite(run) {
  const sum = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 }
  for (const shard of shards) {
    const report = await run(shard)
    const label = "Shard " + shard
    if (!report.startsWith(label + "\n")) throw new Error("Expected " + label)
    const counts = totals(report, label)
    if (!counts.pass) throw new Error("No passing tests in " + label)
    for (const key of Object.keys(sum)) sum[key] += counts[key]
  }
  return Object.entries(sum).map(([key, value]) => "# " + key + " " + value).join("\n")
}

const testFileName = /^(?:\/repo\/)?(test\/\S+\.[cm]?[jt]s)$/
const excerptLines = 200

function reportLines(text) {
  const lines = text.split("\n")
  if (lines.at(-1) === "") lines.pop()
  return lines
}

// What the full suite prints on failure: each top-level failure with the 16 lines after it, and for
// a test file that died, the last case that file announced before its record. Then the last 15 lines.
export function failureExcerpt(tap) {
  const lines = reportLines(tap)
  const out = []
  lines.forEach((line, index) => {
    const failure = /^not ok \d+ - (.*)$/.exec(line)
    if (!failure) return
    // A block stops before the next failure, which prints its own block.
    const next = lines.findIndex((l, i) => i > index && l.startsWith("not ok "))
    const end = Math.min(index + 16, next === -1 ? lines.length - 1 : next - 1)
    out.push(...lines.slice(index, end + 1))
    const file = testFileName.exec(failure[1])?.[1]
    if (!file) return
    const prefix = "# faff-case-start: " + file + " > "
    const last = lines.slice(0, index).findLast(l => l.startsWith(prefix))
    out.push(last ?? "# no case-start line for " + file)
  })
  return [...out.slice(0, excerptLines), ...lines.slice(-15)].join("\n")
}

// One "UNIT died:" line for each test file whose process died, read from failureExcerpt output.
// A record counts once, and only with the case-start note that follows its block, so a record the
// 200-line cap cut off, or one the closing lines merely repeat, is left out.
export function deathSummary(text) {
  const lines = reportLines(text)
  const seen = new Set()
  const deaths = []
  lines.forEach((line, index) => {
    const file = testFileName.exec(/^not ok \d+ - (.*)$/.exec(line)?.[1] ?? "")?.[1]
    if (!file || seen.has(line)) return
    seen.add(line)
    const nextFailure = lines.findIndex((l, i) => i > index && l.startsWith("not ok "))
    const block = lines.slice(index + 1, Math.min(index + 18, nextFailure === -1 ? lines.length : nextFailure))
    const started = "# faff-case-start: " + file + " > "
    const note = block.find(l => l.startsWith(started) || l === "# no case-start line for " + file)
    const cause = block.map(l => /^\s+signal: '([A-Z0-9]+)'$/.exec(l)?.[1] ?? /^\s+exitCode: (\d+)$/.exec(l)?.[1]).find(Boolean)
    if (!note || !cause) return
    const how = /^\d+$/.test(cause) ? "exit " + cause : cause
    deaths.push("UNIT died: " + file + " (" + how + ") last case: " + (note.startsWith(started) ? note.slice(started.length) : "none"))
  })
  // A case-start line from a test file that skips the helper may hold control characters.
  return deaths.map(line => line.replace(/[\u0000-\u001f\u007f]/g, " "))
}

// The last limitBytes bytes of the text as UTF-8, moved forward to the next whole character.
export function lastWholeChars(text, limitBytes) {
  const body = Buffer.from(text).subarray(-limitBytes)
  let start = 0
  while (start < body.length && (body[start] & 0xc0) === 0x80) start++
  return body.subarray(start)
}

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

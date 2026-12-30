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

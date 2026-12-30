// Observed response windows in an installed delivery fixture.
import { stamp } from "../lib/py.ts";
import type { Call } from "./response-timeline.ts";

/** A response with its tool calls keyed by call id, as `load_responses` builds it. */
export interface Response {
  at: string;
  parent: string | null;
  tools: Record<string, Call>;
  usage?: Record<string, number>;
  [key: string]: any;
}

export interface LedgerEvent {
  ts: string;
  type: string;
  [key: string]: any;
}

/** Seconds since the epoch. Throws on text that is not an ISO time with a zone. */
export function instant(text: string): number {
  const seconds = stamp(text);
  if (seconds === null) throw new Error("Invalid time with zone: " + JSON.stringify(text));
  return seconds;
}

export function graft_windows(rows: Response[]) {
  const dispatches = new Set<string | null>();
  for (const r of rows) for (const c of Object.values(r.tools)) if (c.name === "Agent" || c.name === "Task") dispatches.add(c.id);
  const contexts = new Map<string, Response[]>();
  for (const r of rows) {
    if (r.parent === null || !dispatches.has(r.parent)) continue;
    if (!contexts.has(r.parent)) contexts.set(r.parent, []);
    contexts.get(r.parent)!.push(r);
  }
  const windows: Record<string, number[]> = {};
  let ambiguous = 0;
  for (const responses of contexts.values()) {
    const starts: [number, string | null][] = [];
    responses.forEach((r, i) => {
      for (const c of Object.values(r.tools)) if (c.verify_build) starts.push([i, c.verify_issue ?? null]);
    });
    if (!starts.length) continue;
    const issues = new Set(starts.map(([, issue]) => issue));
    const [issue] = issues;
    if (issues.size !== 1 || issue === null || issue === undefined) {
      ambiguous += 1;
      continue;
    }
    (windows[issue] ??= []).push(responses.length - starts[0]![0]);
  }
  return { by_issue: windows, ambiguous_worker_contexts: ambiguous };
}

export function wave_windows(rows: Response[], events: LedgerEvent[], recorded_waves: number[]) {
  const ascending = (a: number, b: number) => a - b;
  const parents = rows.filter((r) => !r.parent);
  const starts = events.filter((e) => e.type === "prep-start" || e.type === "build-start").map((e) => instant(e.ts)).sort(ascending);
  const checkpoints = parents.filter((r) => Object.values(r.tools).some((c) => c.wave_checkpoint)).map((r) => instant(r.at)).sort(ascending);
  const spans: [number, number][] = [];
  for (const end of checkpoints) {
    const start = starts.find((s) => (!spans.length || s > spans.at(-1)![1]) && s <= end);
    if (start !== undefined) spans.push([start, end]);
  }
  const numbered = recorded_waves.length === spans.length && recorded_waves.every((n, i) => n === i + 1);
  if (!spans.length || !numbered || starts.at(-1)! > spans.at(-1)![1]) {
    return { by_wave: null, outside_or_unattributed: parents.length };
  }
  const counts: Record<number, number> = {};
  spans.forEach(([start, end], i) => {
    counts[i + 1] = parents.filter((r) => start <= instant(r.at) && instant(r.at) <= end).length;
  });
  const inside = Object.values(counts).reduce((a, b) => a + b, 0);
  return { by_wave: counts, outside_or_unattributed: parents.length - inside };
}

export function request_metrics(rows: Response[], events: LedgerEvent[], recorded_waves: number[], shipped_issues: Iterable<string>) {
  const shipped = new Set(shipped_issues);
  const graft = graft_windows(rows);
  const per_issue = Object.fromEntries(Object.entries(graft.by_issue).map(([issue, counts]) => [issue, counts.reduce((a, b) => a + b, 0)]));
  const covered = Object.keys(per_issue).filter((issue) => shipped.has(issue));
  return {
    shipped_issues: [...shipped].sort(),
    all_responses_per_shipped_issue: shipped.size ? rows.length / shipped.size : null,
    parent_responses: wave_windows(rows, events, recorded_waves),
    graft_verification_to_return: {
      ...graft,
      shipped_without_window: [...shipped].filter((issue) => !covered.includes(issue)).sort(),
      mean_per_covered_shipped_issue: covered.length ? covered.reduce((sum, issue) => sum + per_issue[issue]!, 0) / covered.length : null,
    },
  };
}

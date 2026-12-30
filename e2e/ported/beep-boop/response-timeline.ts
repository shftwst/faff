// Observe complete stream-json records without retaining prompt or tool contents.
import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { utcNowIso } from "../lib/py.ts";

type Obj = Record<string, any>;

export const MODEL_COUNTERS: Record<string, string> = {
  inputTokens: "input_tokens",
  cacheCreationInputTokens: "cache_creation_input_tokens",
  cacheReadInputTokens: "cache_read_input_tokens",
  outputTokens: "output_tokens",
};

function is_object(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function is_count(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** True when `data` is an object that holds a whole, non-negative number under every key. */
export function complete_counts(data: unknown, keys: Iterable<string> | Record<string, string>): boolean {
  const names = typeof (keys as Iterable<string>)[Symbol.iterator] === "function" ? [...(keys as Iterable<string>)] : Object.keys(keys);
  return is_object(data) && names.every((k) => is_count(data[k]));
}

/** Keep only numeric counters. A partial model set cannot establish the total. */
export function model_receipt(usage: unknown): Record<string, Record<string, number>> | null {
  if (!is_object(usage) || !Object.keys(usage).length) return null;
  if (!Object.values(usage).every((row) => complete_counts(row, MODEL_COUNTERS))) return null;
  return Object.fromEntries(
    Object.entries(usage).map(([model, row]) => [model, Object.fromEntries(Object.keys(MODEL_COUNTERS).map((k) => [k, row[k]]))]),
  );
}

// Recognize direct fixture CLI invocations. A mention in a log or a help lookup
// does not start a measurement window.
export const CLI = String.raw`(?:^|[;&|(]\s*|\n\s*)(?:timeout\s+\d+[smh]?\s+)?(?:"?\$(?:faff|F|FAFF)"?|faff)\s+`;

const VERIFY = new RegExp(CLI + String.raw`graft\s+verify-build\s+(--[^;&|\n]+)`);
const VERIFY_ISSUE = /--issue\s+["']?(KIT-\d+)\b/;
const WAVE_CHECKPOINT = new RegExp(CLI + String.raw`run\s+checkpoint\s+[^;&|\n]*?--phase\s+wave\b`);

export interface Markers {
  verify_build?: boolean;
  verify_issue?: string | null;
  wave_checkpoint?: boolean;
}

export function markers(name: unknown, command: string): Markers {
  const result: Markers = {};
  if (name === "Bash") {
    const verify = VERIFY.exec(command);
    if (verify) {
      const issue = VERIFY_ISSUE.exec(verify[1]!);
      result.verify_build = true;
      result.verify_issue = issue ? issue[1]! : null;
    }
    if (WAVE_CHECKPOINT.test(command)) result.wave_checkpoint = true;
  }
  return result;
}

function text(value: unknown): string {
  if (value === undefined) return "";
  return typeof value === "string" ? value : JSON.stringify(value) ?? "";
}

const CATEGORIES = ["heartbeat", "sentry", "checkpoint", "run-ledger", "evidence", "decision-capture", "git ", "gh pr", "npm test"];

export interface Call extends Markers {
  id: string | null;
  name: string | null;
  issues: string[];
  categories: string[];
}

export interface Row {
  at: string;
  response: string;
  parent: string | null;
  model: string | null;
  tools: Call[];
  usage: Record<string, number>;
}

/** One timeline row for an assistant event, or null for any other event. Python raised on a record that is valid JSON but not an object; here that record is skipped. */
export function record(event: unknown, at: string): Row | null {
  if (!is_object(event) || event.type !== "assistant") return null;
  const message: Obj = is_object(event.message) ? event.message : {};
  if (!message.id) return null;
  const calls: Call[] = [];
  for (const block of Array.isArray(message.content) ? message.content : []) {
    if (!is_object(block) || block.type !== "tool_use") continue;
    const name = block.name ?? null;
    const args: Obj = is_object(block.input) ? block.input : {};
    // Record issue keys and known command categories only.
    const found = (text(args.description) + " " + text(args.id) + " " + text(args.command)).match(/\bKIT-\d+\b/g) ?? [];
    const cmd = text(args.command);
    calls.push({
      id: block.id ?? null,
      name,
      issues: [...new Set(found)].sort(),
      categories: CATEGORIES.filter((tag) => cmd.includes(tag)),
      ...markers(name, cmd),
    });
  }
  const usage = Object.fromEntries(
    Object.entries(is_object(message.usage) ? message.usage : {}).filter(([, v]) => typeof v === "number" && Number.isInteger(v)),
  ) as Record<string, number>;
  return { at, response: message.id, parent: event.parent_tool_use_id ?? null, model: message.model ?? null, tools: calls, usage };
}

const NEWLINE = 0x0a;

/**
 * Follows the raw stream file while the run writes it and appends one row per assistant record to
 * the target. Python ran this on a thread inside a `with` block; here `start()` begins the loop
 * and `await close()` stops it after the last complete line has been read.
 */
export class Timeline {
  raw: string;
  target: string;
  private finished = false;
  private wake: (() => void) | null = null;
  private files: { source: number; out: number } | null = null;
  private running: Promise<unknown> | null = null;

  constructor(raw: string, target: string) {
    this.raw = raw;
    this.target = target;
  }

  stopped(): boolean {
    return this.finished;
  }

  stop(): void {
    this.finished = true;
    this.wake?.();
  }

  // Python opened both files on the thread, so a target that already existed ended the thread
  // unseen and the run carried on with no timeline. Opening here fails before the run starts.
  private open(): { source: number; out: number } {
    const source = openSync(this.raw, "r");
    try {
      return { source, out: openSync(this.target, "wx") };
    } catch (err) {
      closeSync(source);
      throw err;
    }
  }

  start(): this {
    this.files = this.open();
    this.running = this.observe().then(
      () => null,
      (err: unknown) => err,
    );
    return this;
  }

  async close(): Promise<void> {
    this.stop();
    const failure = await this.running;
    if (failure) throw failure;
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      const self = this;
      function done() {
        clearTimeout(timer);
        self.wake = null;
        resolve();
      }
      this.wake = done;
    });
  }

  async observe(): Promise<void> {
    const { source, out } = this.files ?? this.open();
    this.files = null;
    const chunk = Buffer.alloc(65536);
    let pending = Buffer.alloc(0);
    let position = 0;
    try {
      for (;;) {
        // Stop only at an end of file observed after the writer finished.
        const finished = this.stopped();
        let read = 0;
        for (let n; (n = readSync(source, chunk, 0, chunk.length, position)) > 0; ) {
          pending = Buffer.concat([pending, chunk.subarray(0, n)]);
          position += n;
          read += n;
        }
        let complete = 0;
        for (let end; (end = pending.indexOf(NEWLINE)) >= 0; complete++) {
          const line = pending.subarray(0, end).toString("utf8");
          pending = pending.subarray(end + 1);
          let event: unknown;
          try {
            event = JSON.parse(line);
          } catch {
            continue;
          }
          const row = record(event, utcNowIso());
          if (row) writeSync(out, JSON.stringify(row) + "\n");
        }
        if (complete || read) continue;
        if (finished) break;
        if (!this.stopped()) await this.pause(200);
      }
    } finally {
      closeSync(source);
      closeSync(out);
    }
  }
}

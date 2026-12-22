// === region:factory — apply the existing eligibility and next kernels to a scoped prep batch ===
import { discoveredInWave } from "./run-wave-mode";
import { dependencyPrs, dependencyStackEnabled, usableDependencyPrs, selectedDependencyBase, type DependencyPr } from "./dependency-readiness";
const argv = require("./argv");
const path = require("node:path");
const capture = require("./decision-capture");
const { findRoot } = require("./shared-infra");
const { readStdinCapped, VALIDATE_MAX_BYTES }: {
  readStdinCapped(limit: number): { over: true } | { over: false; text: string };
  VALIDATE_MAX_BYTES: number;
} = require("./ratified-scope");
const config: {
  resolveLabelPrefix(root: string): { prefix?: string; error?: string };
  resolveControlLabels(root: string): { names?: Record<string, string>; error?: string };
} = require("./config");
const eligible: {
  automationEligible(labels: string[], automationDefault: string, trackerPresent: boolean): boolean;
  normalizeEligibilityLabels(labels: string[], prefix: string, automateName?: string): string[];
} = require("./eligible");
type NextStep = (input: {
  status: string;
  spec: string;
  eligible: boolean;
  blocked: boolean;
  parked: boolean;
  ifEligible: boolean;
  awaitingSpecReview: boolean;
}) => [string, string];

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((label) => typeof label === "string");
}

function routeRows(input: unknown, prefix: string, names: Record<string, string>, nextStep: NextStep, discovered: Set<string>, mode: "prep-queue" | "routes") {
  if (!object(input) || input.complete !== true || !Array.isArray(input.issues)) {
    throw new Error("expected complete:true and an ordered issues array");
  }
  const ids = new Set<string>();
  const routes = [];
  const name = (role: string) => names[role] ?? `${prefix}-${role}`;
  const automate = name("automate");
  const parked = name("parked");
  const awaitingReview = name("awaiting-spec-review");
  for (const [index, row] of input.issues.entries()) {
    if (!object(row) || typeof row.id !== "string" || row.id === "" || row.id !== row.id.trim() ||
        typeof row.status !== "string" || typeof row.spec !== "string" ||
        !strings(row.labels) || (row.open_blockers !== undefined && !strings(row.open_blockers)) ||
        (row.awaiting_spec_review !== undefined && typeof row.awaiting_spec_review !== "boolean")) {
      throw new Error(`issues[${index}] has missing or invalid routing facts`);
    }
    const blockers = row.open_blockers;
    const blocked = mode === "prep-queue" && row.blocked === undefined && blockers !== undefined
      ? blockers.length > 0 : row.blocked;
    if (typeof blocked !== "boolean") throw new Error(`issues[${index}] has missing or invalid routing facts`);
    if (blockers !== undefined && blocked !== (blockers.length > 0)) {
      throw new Error(`issues[${index}]: blocked disagrees with open_blockers`);
    }
    const key = row.id.toLowerCase();
    if (ids.has(key)) throw new Error(`duplicate issue at issues[${index}]`);
    ids.add(key);

    const normal = eligible.normalizeEligibilityLabels(row.labels, prefix, automate);
    const labelEligible = eligible.automationEligible(normal, "opt-in", true);
    const state = {
      status: row.status, spec: row.spec, blocked: mode === "prep-queue" ? false : blocked,
      eligible: labelEligible || discovered.has(row.id),
      parked: row.labels.includes(parked), ifEligible: false,
      awaitingSpecReview: row.labels.includes(awaitingReview) || row.awaiting_spec_review === true,
    };
    const [step, reason] = nextStep(state);
    if (step === "error" && mode === "prep-queue") throw new Error(`issues[${index}]: ${reason}`);

    routes.push({ id: row.id, state, step, reason, normal, labelEligible, blocked, blockers });
  }
  return routes;
}

// Only an external or unparked in-review parent can supply a base. The owning
// run and the parent's automation label do not change the live PR facts.
function externalDependencies(rows: ReturnType<typeof routeRows>, parents: Map<string, DependencyPr>) {
  if (!parents.size) return parents;
  const observed = new Map(rows.map(row => [row.id.toLowerCase(), row]));
  return new Map([...parents].filter(([id]) => {
    const row = observed.get(id);
    return !row || (row.state.status === "in-review" && !row.state.parked);
  }));
}

// A batch pins one PR per issue. Reuse its ancestry proof within this
// invocation only. Preserve parent order for ties at the same Git tip.
function batchBase(root: string) {
  const cache = new Map<string, DependencyPr | null>();
  return (parents: DependencyPr[]) => {
    if (!parents.length) return null;
    const key = JSON.stringify(parents.map(parent => parent.issue));
    if (!cache.has(key)) cache.set(key, selectedDependencyBase(parents, root));
    return cache.get(key) ?? null;
  };
}

function prepQueue(rows: ReturnType<typeof routeRows>, plan: boolean, parents: Map<string, DependencyPr>, root: string) {
  const baseFor = batchBase(root);
  const candidates = new Map<string, { id: string; needsPrep: boolean; blockers: string[] }>();
  for (const row of rows) {
    if (row.state.status !== "backlog" && row.state.status !== "todo") continue;
    if (row.step !== "prep" && !(row.step === "graft" && row.state.status === "todo")) continue;
    if (row.blocked && !row.blockers) continue;
    candidates.set(row.id.toLowerCase(), {
      id: row.id, needsPrep: row.step === "prep", blockers: (row.blockers ?? []).map(id => id.toLowerCase()),
    });
  }

  const externalParents = (key: string): DependencyPr[] => {
    const seen = new Set<string>();
    const inherited: DependencyPr[] = [];
    const pending = [...(candidates.get(key)?.blockers ?? [])];
    while (pending.length) {
      const id = pending.pop();
      if (id === undefined || seen.has(id)) continue;
      seen.add(id);
      const parent = parents.get(id);
      if (parent) inherited.push(parent);
      else pending.push(...(candidates.get(id)?.blockers ?? []));
    }
    return inherited;
  };
  const reachable = new Set<string>(Array.from(parents.entries())
    .filter(([, parent]) => baseFor([parent]) !== null).map(([id]) => id));
  let previousSize: number;
  do {
    previousSize = reachable.size;
    for (const [key, row] of candidates) {
      if (!reachable.has(key) && row.blockers.every(id => reachable.has(id))) {
        const inherited = externalParents(key);
        if (!inherited.length || baseFor(inherited) !== null) reachable.add(key);
      }
    }
  } while (reachable.size !== previousSize);
  const members = Array.from(candidates.entries()).filter(([key, row]) => reachable.has(key) && row.needsPrep);
  const prep = members.map(([, row]) => row.id);
  if (!plan) return { prep };

  // A specced intermediate still carries its upstream prep dependencies.
  const waits = members.map(([, row]) => {
    const pending = [...row.blockers];
    const seen = new Set<string>();
    const prerequisites: string[] = [];
    while (pending.length) {
      const id = pending.pop();
      if (id === undefined) break;
      if (seen.has(id)) continue;
      seen.add(id);
      if (parents.has(id)) continue;
      const blocker = candidates.get(id);
      if (!blocker) throw new Error("unresolved prerequisite " + id);
      if (blocker.needsPrep) prerequisites.push(blocker.id);
      else for (const upstream of blocker.blockers) pending.push(upstream);
    }
    return [row.id, prerequisites];
  });
  const stackParents: Record<string, DependencyPr[]> = {};
  const stackBases: Record<string, DependencyPr> = {};
  for (const [key, row] of members) {
    const inherited = externalParents(key);
    const base = baseFor(inherited);
    if (base) { stackParents[row.id] = inherited; stackBases[row.id] = base; }
  }
  return { prep, wait_for: Object.fromEntries(waits), ...(Object.keys(stackParents).length
    ? { stack_parents: stackParents, stack_bases: stackBases } : {}) };
}

// Re-entry is narrower than the initial prep drain. A queued prerequisite
// cannot substitute for a verified open PR, even if both tickets need prep.
function wavePlan(rows: ReturnType<typeof routeRows>, parents: Map<string, DependencyPr>, root: string, nextStep: NextStep) {
  const prep: string[] = [], graft: string[] = [];
  const held: Record<string, string[]> = {};
  const stack = new Map<string, string>();
  const baseFor = batchBase(root);
  for (const row of rows) {
    if (row.step === "error") throw new Error(row.id + ": " + row.reason);
    const status = row.state.status;
    if (status !== "backlog" && status !== "todo") {
      (held[status] ??= []).push(row.id);
      continue;
    }
    if (row.blocked && (row.step === "prep" || row.step === "blocked")) {
      const ids = [...new Set(row.blockers?.map(id => id.toLowerCase()))];
      const pinned = ids.flatMap(id => parents.get(id) ?? []);
      const base = pinned.length === ids.length ? baseFor(pinned) : null;
      if (!base) {
        (held.blocked ??= []).push(row.id);
        continue;
      }
      row.state.blocked = false;
      [row.step, row.reason] = nextStep(row.state);
      stack.set(row.id, base.issue);
    }
    if (row.step === "prep") prep.push(row.id);
    else if (row.step === "graft") graft.push(row.id);
    else (held[row.step] ??= []).push(row.id);
  }
  return { prep, graft, held, ...(stack.size ? { stack_on: Object.fromEntries(stack) } : {}) };
}

// Readiness is a consult. Only the later tracker gate knows which action actually ran.
function routeResults(rows: ReturnType<typeof routeRows>, root: string, dir: string | undefined, plan: ReturnType<typeof wavePlan> | null) {
  if (dir) {
    const run = path.basename(dir);
    for (const row of rows) {
      const record = (kernel: string, normalised_inputs: unknown, verdict: unknown) => {
        const correlationId = capture.mintConsultCorrelationId(root, run, row.id, kernel);
        capture.captureDecision({ kernel, normalised_inputs, verdict, issue: row.id, root, run, correlationId });
      };
      record("eligible", { labels: row.normal, automationDefault: "opt-in", trackerPresent: true }, { eligible: row.labelEligible });
      if (row.step !== "error") record("next", row.state, row.step);
    }
  }
  return plan ?? { routes: rows.map(({ id, step, reason }) => step === "error" ? { id, error: reason } : { id, next: step }) };
}

const spec = { flags: { "--wave": { arity: 0 }, "--plan": { arity: 0 }, "--root": { arity: 1 }, "--run-dir": { arity: 1 } }, positionals: { min: 0, max: 0 } };

function cmdPrepQueue(args: string[], nextStep: NextStep, mode: "prep-queue" | "routes" = "prep-queue"): number {
  const usage = `usage: faff next ${mode} ${mode === "routes" ? "[--wave]" : "[--plan]"} [--root DIR] [--run-dir DIR] < facts.json`;
  const { values, errors } = argv.parseArgs(args, spec);
  if (errors.length) return argv.usageError(errors, usage);
  try {
    if (values["--wave"] && (mode !== "routes" || values["--plan"])) throw new Error("--wave requires next routes without --plan");
    const root = values["--root"] ?? findRoot();
    const prefix = config.resolveLabelPrefix(root);
    const labels = config.resolveControlLabels(root);
    if (prefix.prefix === undefined || labels.names === undefined) {
      throw new Error(prefix.error ?? labels.error ?? "control labels could not be resolved");
    }
    const raw = readStdinCapped(VALIDATE_MAX_BYTES);
    if (raw.over) throw new Error("facts exceed one MiB");
    const input: unknown = JSON.parse(raw.text);
    const dir = values["--run-dir"] ?? process.env.FAFF_RUN_DIR;
    const rows = routeRows(input, prefix.prefix, labels.names, nextStep, discoveredInWave(root, dir), mode);
    const prs = dependencyPrs(object(input) ? input.dependency_prs : undefined);
    const parents = externalDependencies(rows, usableDependencyPrs(prs, prs.length > 0 && dependencyStackEnabled(root)));
    if (mode === "prep-queue") {
      process.stdout.write(JSON.stringify(prepQueue(rows, Boolean(values["--plan"]), parents, root)) + "\n");
    } else {
      const plan = values["--wave"] ? wavePlan(rows, parents, root, nextStep) : null;
      process.stdout.write(JSON.stringify(routeResults(rows, root, dir, plan)) + "\n");
    }
    return 0;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`faff next ${mode}: ${reason}\n`);
    return 2;
  }
}

module.exports = { cmdPrepQueue };

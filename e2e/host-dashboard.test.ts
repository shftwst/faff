// Holds the Grafana dashboard and the suggested alert rules (host/grafana/) to what the suite
// writes: every query names a gauge the suite emits or a field a record row holds. No Grafana, Loki
// or Prometheus is started here, so this says the queries name real things, not how a panel looks.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { METRIC_FAMILIES } from "./domain/daily-suite/metrics.ts";
import { RECORD_FIELDS, RECORD_STREAMS, type RecordStream } from "./domain/daily-suite/records.ts";

interface Target {
  readonly refId: string;
  readonly expr: string;
  readonly legendFormat?: string;
  readonly datasource: { readonly type: string; readonly uid: string };
}

interface Panel {
  readonly type: string;
  readonly title: string;
  readonly description?: string;
  readonly datasource?: { readonly type: string; readonly uid: string };
  readonly targets?: readonly Target[];
}

const TEXT = readFileSync(new URL("./host/grafana/faff-e2e.json", import.meta.url), "utf8");
const ALERTS = readFileSync(new URL("./host/grafana/alerts.md", import.meta.url), "utf8");
const dashboard: { readonly uid: string; readonly title: string; readonly panels: readonly Panel[]; readonly templating: { readonly list: readonly { readonly name: string; readonly type: string; readonly query: unknown }[] } } = JSON.parse(TEXT);
const panels = dashboard.panels.filter((panel) => panel.type !== "row");
const targets = panels.flatMap((panel) => (panel.targets ?? []).map((target) => ({ panel: panel.title, ...target })));

/** The labels every series and stream carries besides the suite's own: Alloy adds the host, and the scrape adds the job. */
const ADDED_LABELS = ["host", "job"];
const VARIABLE = { prometheus: "${prometheus}", loki: "${loki}" } as const;

test("the dashboard is valid JSON with data source variables for Prometheus and Loki, and no data source is written into it", () => {
  assert.deepEqual([dashboard.uid, dashboard.title], ["faff-e2e", "faff end-to-end suite"]);
  assert.deepEqual(dashboard.templating.list.map((variable) => [variable.name, variable.type]), [["prometheus", "datasource"], ["loki", "datasource"], ["host", "query"]]);
  assert.deepEqual(dashboard.templating.list.slice(0, 2).map((variable) => variable.query), ["prometheus", "loki"]);
  const uids = [...TEXT.matchAll(/"uid": "([^"]*)"/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(uids)].toSorted(), ["${loki}", "${prometheus}", "faff-e2e"]);
  assert.equal(/—|[\u{1F300}-\u{1FAFF}]/u.test(TEXT), false);
});

test("every panel has a title, says what it shows, and has a query against one of the two variables", () => {
  assert.equal(panels.length >= 15, true);
  for (const panel of panels) {
    assert.equal(panel.title !== "" && (panel.description ?? "") !== "", true, panel.title);
    assert.equal((panel.targets ?? []).length > 0, true, `${panel.title} has no query`);
    const kind = panel.datasource?.type === "loki" ? "loki" : "prometheus";
    assert.deepEqual(panel.datasource, { type: kind, uid: VARIABLE[kind] }, panel.title);
    for (const target of panel.targets ?? []) {
      assert.equal(target.expr.trim() !== "", true, panel.title);
      assert.deepEqual(target.datasource, panel.datasource, `${panel.title} ${target.refId}`);
      assert.equal(target.expr.includes('host=~"$host"'), true, `${panel.title} ${target.refId} is not narrowed to the host chosen`);
    }
  }
  assert.deepEqual([...new Set(panels.map((panel) => panel.title))].length, panels.length);
});

const FAMILIES = new Map(METRIC_FAMILIES.map((family) => [family.name, family.labels]));

/** Each gauge a PromQL expression names, with the labels its selector matches on. */
const gaugesIn = (expr: string): readonly { readonly name: string; readonly labels: readonly string[] }[] =>
  [...expr.matchAll(/\b(faff_e2e_[a-z0-9_]+)(?:\{([^}]*)\})?/g)].map((match) => ({ name: String(match[1]), labels: [...(match[2] ?? "").matchAll(/([a-z_]+)\s*(?:=~|!~|!=|=)/g)].map((label) => String(label[1])) }));

const legendLabels = (legend: string | undefined): readonly string[] => [...(legend ?? "").matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((match) => String(match[1]));

const checkPromQl = (where: string, expr: string, legend: string | undefined): void => {
  const named = gaugesIn(expr);
  assert.equal(named.length > 0, true, `${where} names no gauge`);
  for (const gauge of named) {
    const labels = FAMILIES.get(gauge.name) ?? assert.fail(`${where} names ${gauge.name}, which the suite does not write`);
    assert.deepEqual(gauge.labels.filter((label) => !labels.includes(label) && !ADDED_LABELS.includes(label)), [], `${where}: labels ${gauge.name} does not have`);
  }
  const known = [...ADDED_LABELS, ...named.flatMap((gauge) => FAMILIES.get(gauge.name) ?? [])];
  assert.deepEqual([...legendLabels(legend), ...[...expr.matchAll(/\bby\s*\(([^)]*)\)/g)].flatMap((match) => String(match[1]).split(",").map((label) => label.trim()))].filter((label) => !known.includes(label)), [], `${where}: labels in the legend or in by()`);
};

test("every Prometheus query names gauges the suite writes, by labels those gauges have", () => {
  const prometheus = targets.filter((target) => target.datasource.type === "prometheus");
  assert.equal(prometheus.length >= 8, true);
  for (const target of prometheus) checkPromQl(`${target.panel} ${target.refId}`, target.expr, target.legendFormat);
  // The check itself: a gauge or a label that does not exist is caught.
  assert.throws(() => checkPromQl("x", 'faff_e2e_no_such_gauge{host=~"$host"}', undefined), /which the suite does not write/);
  assert.throws(() => checkPromQl("x", 'faff_e2e_last_run_red{model="haiku"}', undefined), /labels faff_e2e_last_run_red does not have/);
  assert.throws(() => checkPromQl("x", "faff_e2e_last_run_red", "{{scenario}}"), /labels in the legend/);
});

/** The fields a LogQL expression reads from the rows of the stream it selects. */
const fieldsIn = (expr: string): { readonly streams: readonly string[]; readonly selectorLabels: readonly string[]; readonly fields: readonly string[] } => {
  const selectors = [...expr.matchAll(/\{((?:[a-z_]+\s*(?:=~|!~|!=|=)\s*"[^"]*"\s*,?\s*)+)\}/g)].map((match) => String(match[1]));
  const afterSelectors = selectors.reduce((text, selector) => text.replace(`{${selector}}`, ""), expr);
  // What a filter compares with is text, not a field name, so quoted and backquoted text goes first, but the paths of a json stage are kept.
  const jsonPaths = [...afterSelectors.matchAll(/\|\s*json((?:\s*[a-z_]+="[a-z_]+"\s*,?)+)/g)].flatMap((match) => [...String(match[1]).matchAll(/([a-z_]+)="([a-z_]+)"/g)].flatMap((pair) => [String(pair[1]), String(pair[2])]));
  const templates = [...afterSelectors.matchAll(/\{\{\s*\.([a-z_]+)\s*\}\}/g)].map((match) => String(match[1]));
  const bare = afterSelectors.replace(/\|\s*json(?:\s*[a-z_]+="[a-z_]+"\s*,?)+/g, "| json").replace(/"[^"]*"|`[^`]*`/g, '""');
  const filters = [...bare.matchAll(/\|\s*([a-z_]+)\s*(?:=~|!~|!=|=)\s*""/g)].map((match) => String(match[1]));
  const grouped = [...bare.matchAll(/\bby\s*\(([^)]*)\)/g)].flatMap((match) => String(match[1]).split(",").map((label) => label.trim()));
  return {
    streams: selectors.flatMap((selector) => [...selector.matchAll(/stream="([a-z]+)"/g)].map((match) => String(match[1]))),
    selectorLabels: selectors.flatMap((selector) => [...selector.matchAll(/([a-z_]+)\s*(?:=~|!~|!=|=)/g)].map((match) => String(match[1]))),
    fields: [...jsonPaths, ...templates, ...filters, ...grouped],
  };
};

const isStream = (name: string): name is RecordStream => RECORD_STREAMS.some((stream) => stream === name);

const checkLogQl = (where: string, expr: string, legend: string | undefined): void => {
  const read = fieldsIn(expr);
  const [stream, ...others] = [...new Set(read.streams)];
  assert.equal(stream !== undefined && others.length === 0 && isStream(stream), true, `${where} must select one record stream, not ${read.streams.join(", ")}`);
  if (stream === undefined || !isStream(stream)) return;
  assert.deepEqual(read.selectorLabels.filter((label) => !["job", "stream", "host"].includes(label)), [], `${where}: a stream has only the labels job, stream and host`);
  assert.equal(expr.includes('job="faff-e2e"'), true, where);
  assert.equal(/\|\s*json\b/.test(expr), true, `${where} reads fields without | json`);
  assert.deepEqual([...read.fields, ...legendLabels(legend)].filter((field) => !RECORD_FIELDS[stream].includes(field)), [], `${where}: fields a ${stream} row does not have`);
};

test("every Loki query selects one record stream by its three labels and reads only fields that stream's rows hold", () => {
  const loki = targets.filter((target) => target.datasource.type === "loki");
  assert.equal(loki.length >= 10, true);
  for (const target of loki) checkLogQl(`${target.panel} ${target.refId}`, target.expr, target.legendFormat);
  assert.deepEqual([...new Set(loki.flatMap((target) => fieldsIn(target.expr).streams))].toSorted(), ["checks", "runs", "trials"]);
  // The check itself: a field of another stream, a field that does not exist and a field made into a stream label are caught.
  const selector = '{job="faff-e2e", stream="runs", host=~"$host"}';
  assert.throws(() => checkLogQl("x", `sum by (model) (count_over_time(${selector} | json [1d]))`, undefined), /fields a runs row does not have/);
  assert.throws(() => checkLogQl("x", `${selector} | json | verdict="red"`, undefined), /fields a runs row does not have/);
  assert.throws(() => checkLogQl("x", `${selector} | json no_such="no_such"`, undefined), /fields a runs row does not have/);
  assert.throws(() => checkLogQl("x", `${selector} | json | line_format "{{.commit}}"`, undefined), /fields a runs row does not have/);
  assert.throws(() => checkLogQl("x", '{job="faff-e2e", stream="trials", model="haiku"} | json', undefined), /only the labels job, stream and host/);
  assert.throws(() => checkLogQl("x", '{job="faff-e2e", stream="events"} | json', undefined), /must select one record stream/);
  assert.doesNotThrow(() => checkLogQl("x", `${selector} | json red_causes="red_causes" | red_causes=~\`.*"step-failed".*\` | red_causes!="model"`, "{{sha}}"));
});

test("each model keeps its own line: no query over trials or pass rates sums the models together", () => {
  const overTrials = targets.filter((target) => target.expr.includes('stream="trials"'));
  assert.equal(overTrials.length >= 3, true);
  for (const target of overTrials) {
    const groups = [...target.expr.matchAll(/\bby\s*\(([^)]*)\)/g)].map((match) => String(match[1]).split(",").map((label) => label.trim()));
    assert.equal(groups.length > 0 && groups.every((labels) => labels.includes("model")), true, `${target.panel} ${target.refId}`);
  }
  for (const target of targets.filter((each) => each.expr.includes("faff_e2e_scenario_"))) assert.equal(/\b(sum|avg|max|min|count)\b/.test(target.expr), false, target.panel);
});

test("the dashboard has the panels an operator was promised", () => {
  const titles = panels.map((panel) => panel.title);
  for (const wanted of [
    "Last daily run", "Hours since the last green daily run", "Tokens against the weekly cap", "Pass rate by day, by scenario and model",
    "Red runs by week: deterministic causes apart from pass rates", "Red runs by week, by cause", "Each gate over the selected range", "Gates that flipped on one commit",
    "Trials by day, by model", "Errors and timeouts by day, by model", "Skill prose size", "Recent runs against main",
  ]) {
    assert.equal(titles.includes(wanted), true, wanted);
  }
});

test("the suggested alert rules name gauges the suite writes", () => {
  const rules = [...ALERTS.matchAll(/```promql\n([^]*?)```/g)].map((match) => String(match[1]).trim());
  assert.equal(rules.length, 4);
  for (const rule of rules) checkPromQl(rule, rule, undefined);
  assert.equal(/—/.test(ALERTS), false);
});

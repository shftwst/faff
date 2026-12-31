# Suggested alert rules for the daily suite

Three rules for the Prometheus that receives the suite's gauges. They are suggestions: the operator adds them to the alerting setup on that machine, and nothing in this repository installs them. Each expression was run against a local Prometheus fed by the suite's own gauges file; none has been run as an alert rule.

The gauges are written at the end of a run, so a rule sees a run once it has finished. `cadence="daily"` is every run that is not the local tier alone.

## No daily run in 26 hours

The daily run starts at 09:00 UTC. Twenty-six hours without a new one means a run was missed, is stuck, or never reached its end. The second expression covers a host whose gauges have gone altogether.

```promql
time() - faff_e2e_last_run_timestamp_seconds{cadence="daily"} > 26 * 3600
```

```promql
absent(faff_e2e_last_run_timestamp_seconds{cadence="daily"})
```

Suggested: `for: 30m`, severity warning. The first run after `METRICS_DIR` is set writes the series, so add the second expression only after that.

## Red on a deterministic cause

The newest run is red because a step failed or timed out, a step log or the baseline file could not be read, or a size or step is worse than the baseline. None of these varies by chance, so one occurrence is worth a look. The suite's own `NOTIFY_CMD` announces the same reds; this rule is for a host where that command is not set, and it stays firing until a later run of the same cadence is clear.

```promql
max by (host, cadence) (faff_e2e_last_run_red_cause{cause!="scenario-pass-rate"}) == 1
```

Suggested: no `for`, severity warning.

## A pass-rate red on three days in seven

A drop in a scenario's pass rate in one run makes that run red and is not announced, because a pass rate varies by chance. The gauge holds each daily run's answer until the next daily run, so its average over seven days is the share of that time the newest daily run was red on a pass rate. Three days of seven is 0.43; the rule uses 0.4 so that runs of uneven length do not hide the third day.

```promql
avg_over_time(faff_e2e_last_run_red_cause{cadence="daily", cause="scenario-pass-rate"}[7d]) >= 0.4
```

Suggested: no `for`, severity info. When it fires, read `findings/latest.md` on the host: a drop that holds over the pooled trials is listed there as a class C finding, with the paired trial that confirms it.

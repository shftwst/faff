// Composes the `daily-suite` command for run.ts:
//   node e2e/run.ts daily-suite {begin,advance,finish,ledger,baseline,rollup,pr-triage} ... (--help lists the options)
// The host launcher starts it inside the suite's container and hands the settings in as environment
// variables. The label model's gateway is read from LOCAL_BASE_URL and LOCAL_API_KEY.

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { DAILY_SUITE_USAGE, DailySuiteCommand } from "./adapters/inbound/cli/daily-suite-command.ts";
import { BUSY_WAITS_MS, HttpLabelGateway, NoLabelGateway } from "./adapters/outbound/daily-suite/http-label-gateway.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";
import { NodeHashes } from "./adapters/outbound/node/node-hashes.ts";
import { NodeMetricsSink } from "./adapters/outbound/node/node-metrics-sink.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeSuiteFiles } from "./adapters/outbound/node/node-suite-files.ts";
import { StderrProgress } from "./adapters/outbound/node/stderr-progress.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import type { LabelGateway } from "./application/ports/outbound/label-gateway.ts";
import { AdvanceDailyRun } from "./application/use-cases/advance-daily-run.ts";
import { BeginDailyRun } from "./application/use-cases/begin-daily-run.ts";
import { CaptureBaselineFromRuns } from "./application/use-cases/capture-baseline.ts";
import { FinishDailyRun } from "./application/use-cases/finish-daily-run.ts";
import { MeasureLedgerAtCommit } from "./application/use-cases/measure-ledger.ts";
import { TriageOpenPullRequests } from "./application/use-cases/triage-pull-requests.ts";
import { WriteRollups } from "./application/use-cases/write-rollups.ts";
import { GATEWAY_KEY, GATEWAY_URL } from "./domain/paired-trial/worker.ts";
import { Maybe } from "./kernel/maybe.ts";

const REPOSITORY = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const dailySuiteCommand = (): DailySuiteCommand => {
  const environment = hostEnvironment();
  const files = new NodeSuiteFiles();
  const processes = new NodeProcessRunner();
  const clock = new SystemClock();
  const gateway = Maybe.fromNullable(environment.get(GATEWAY_URL))
    .filter((url) => url !== "")
    .match<LabelGateway>({
      some: (baseUrl) => new HttpLabelGateway({ baseUrl, key: Maybe.fromNullable(environment.get(GATEWAY_KEY)).filter((key) => key !== "").unwrapOr("local"), busyWaitsMs: BUSY_WAITS_MS }),
      nothing: () => new NoLabelGateway(),
    });
  return new DailySuiteCommand(
    {
      begin: new BeginDailyRun({ files, processes, digest: new NodeHashes(), clock }),
      advance: new AdvanceDailyRun({ files, clock, progress: new StderrProgress() }),
      finish: new FinishDailyRun({ files, gateway, clock, metrics: new NodeMetricsSink(), processes }),
      ledger: new MeasureLedgerAtCommit({ files, processes, clock }),
      baseline: new CaptureBaselineFromRuns(files),
      rollup: new WriteRollups(files),
      triage: new TriageOpenPullRequests({ files, processes }),
    },
    { suite: REPOSITORY, environment },
  );
};

export const DAILY_SUITE: ComposedCommand = { name: "daily-suite", usage: DAILY_SUITE_USAGE, compose: dailySuiteCommand };

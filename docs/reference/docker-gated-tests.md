# Write a test that needs Docker

A test shard can load files whose tests it will never run. Starting a
container during discovery repeats that work across shards and can delay
other tests. Probe the daemon once and keep expensive work inside the test.

## 1. Check for a running daemon

At module scope, use `docker info` to set a skip reason.

```js
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const available = spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0;
const skip = available ? false : "Docker daemon unavailable";
```

## 2. Gate only the work that needs Docker

Pass `{ skip }` to `test`. Move image builds, container launches and
`docker exec` calls into the test body. Register cleanup with `t.after`
before assertions so a failure still releases resources.

If a particular capability is unavailable, use `t.skip(reason)` and return
from that case. Keep ordinary assertions active. A failed assertion in a
running container is a test failure.

## 3. Check both paths

Run the file once with a working daemon and once with Docker unavailable.
Confirm that the second run skips only the Docker cases.

See the [holdout integration test](../../test/holdout-rpc-evaluate-integration.test.mjs).
Its `SKIP_E2E` check runs at discovery. Its `buildImage` call runs inside
the gated test.

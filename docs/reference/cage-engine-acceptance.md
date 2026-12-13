# Check a runner's nested Docker engine

Use this procedure when accepting a new runner image for faff's test
environments. The runner must use its own Docker-compatible engine and
Compose plugin. Check that services start, that the runner can reach
them and that teardown removes them. Check host isolation separately.

The [rootless CI job](../../.github/workflows/validate.yml) exercises the
environment and holdout tests. It cannot establish which sockets, mounts
or network routes a particular runner has. Record the image, engine,
network settings and results with the acceptance decision.

## Before starting

Ask the host operator to confirm the runner has no mounted host Docker
socket or connection to the host daemon. Stop if either is present.
A nested daemon can have its own socket at the same path. Check its
origin in the runner's mount configuration.

Use a disposable, private runner with port 9000 free. The example starts
a MinIO test service with development credentials and publishes a port.
Keep it unreachable from untrusted networks. Inside the runner check the
engine selected by the Docker context and `DOCKER_HOST`.

```sh
docker info
docker compose version
docker info --format '{{.SecurityOptions}}'
```

For a rootless image, expect `rootless` in the last result. Record a
privileged nested daemon as weaker isolation. Resolve an unavailable
engine or Compose plugin in the image before continuing.

## 1. Start a service inside the runner

Use the same shell for steps 1 to 3. The temporary directory keeps this
plan separate from any project files. The generated project name is
unique to this run. If startup fails, still follow step 3.

```sh
work=$(mktemp -d)
cd "$work" || exit 1
project="cage-accept-$$"
cat > profile.json <<'EOF'
{"schema":1,"datastores":[{"kind":"minio","evidence":"temporary acceptance check"}],"deploy_targets":[]}
EOF
faff env compose-gen --profile profile.json --out .faff/env/docker-compose.yml \
  --project "$project" > plan.json
faff env up --plan plan.json --project "$project"
```

Expect one healthy service. An empty plan cannot test connectivity.
For a real repository, `faff profile mine` can provide a profile if the
project declares services. Use that project's own HTTP check in step 2.

## 2. Check the published port

Run this inside the runner, outside the service container. A container's
internal check can pass even when the published port is unreachable.

```sh
endpoint=$(node -p 'require("./plan.json").endpoints.minio')
curl --fail --silent --show-error --output /dev/null --write-out '%{http_code}\n' \
  "$endpoint/minio/health/ready"
```

Expect HTTP `200`. The plan's `health_checks[].path` for this datastore
contains a command for the container with an expected exit code of `0`.
Use the published endpoint for the HTTP request. Treat the generated
plan as private because it contains test credentials.

## 3. Confirm teardown

For a healthy environment, optionally exercise the fixture loader with
`faff env seed --plan plan.json --project "$project"` before teardown.

```sh
faff env down --project "$project"
docker info >/dev/null
docker ps -a --filter "label=com.docker.compose.project=$project" --format '{{.Names}}'
docker volume ls --filter "label=com.docker.compose.project=$project" --format '{{.Name}}'
```

All commands should succeed and both lists should be empty. If the daemon
is unavailable, restore it and repeat the checks. `env down` is idempotent
and can exit successfully while the daemon is unreachable. Keep the plan
until you confirm cleanup.

## 4. Check host isolation

The host operator creates a temporary marker in a persistent, host-only
directory. Use a private home directory if it is on persistent storage.
Record both absolute paths and confirm the marker exists.

```sh
docker info --format '{{.DockerRootDir}}'
marker=$(mktemp "$HOME/faff-cage-accept.XXXXXXXX")
test -f "$marker" && printf '%s\n' "$marker"
```

Inside the runner, replace the two example paths with those exact host
paths. The third path is a positive control created inside the runner.

```sh
host_root='/replace/with/host/data/root'
host_marker='/replace/with/host/marker'
control=$(mktemp)
node - "$control" "$host_root" "$host_marker" <<'NODE'
const { lstatSync } = require("node:fs")
const [control, ...paths] = process.argv.slice(2)
try {
  if (!lstatSync(control).isFile()) throw new Error()
  console.log("Control present")
} catch {
  console.error("Invalid control")
  process.exit(2)
}
for (const path of paths) {
  if (!path.startsWith("/") || path.startsWith("/replace/")) {
    console.error("Supply the absolute host paths")
    process.exit(2)
  }
  try {
    lstatSync(path)
    console.log("Visible", path)
    process.exitCode = 1
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.error("Inconclusive", path, err.code)
      process.exit(2)
    }
    console.log("Absent", path)
  }
}
NODE
```

Only `ENOENT` counts as absent. An access error such as `EACCES` leaves
the check inconclusive. Exit `0` means both paths were absent, `1` means a
path was visible and `2` means the check could not establish a result.

| Observation | Decision |
|---|---|
| Control missing, a path unconfirmed or a probe failed | Invalid check. Fix it and repeat. |
| Host marker or host data visible, or host engine accessible | Reject the image. |
| The same data path exists on both sides | Withhold acceptance until the host operator verifies which filesystem is mounted there. |
| Control present, both host paths absent and no access to the host engine | Record a pass for these probes. |

Remove the host marker on the host and the control and work directory
inside the runner. These checks cover the paths and engine tested. Review
other shared mounts, credentials and network access before relying on
[isolation for an automated run](architecture/l3-l4-architecture.md).

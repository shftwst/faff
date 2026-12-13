# Run the governor as its own Fly app

Use this optional setup when a Fly runner needs signed merge grants from
a separate machine. Commissaire, the governance subsystem in faff, can
then [check the signer](verify-run-evidence.md#check-the-signer) against a
fingerprint approved on the protected branch.

```text
Operator  ->  review deployment and pin the public key
Runner    ->  private TCP on port 7650  ->  governor  ->  signing key on its volume
```

## Never on the default organisation network

Anyone who can use the governor's TCP endpoint can obtain a producer key
and advance a run's ledger. The listener has no transport security. Use a
dedicated private network (6PN) and keep both conditions true.

1. No other app is ever created on the custom network.
2. The runner app's machines hold no Fly token that can create an app, or that can deploy to, SSH into or manage volumes of the governor app.

Stop using this deployment for independent evidence if either condition fails.

**The Fly network basis.** The operator accepted the following evidence on
2026-10-14. The documents do not establish whether a machine can impersonate
another address on the same network. Restricting membership to two apps
means all other machines on the network belong to the allowed runner.

- [Custom private networks](https://docs.fly.io/networking/custom-private-networks) says "Apps on separate 6PNs can never communicate unless explicitly configured to do so." It also says "You can't add an existing app to a custom 6PN or change an app's 6PN."
- [Private networking](https://docs.fly.io/networking/private-networking) says "The Fly.io platform won't forward packets between different 6PNs, unless you explicitly allow it".
- [Fly's network design](https://fly.io/blog/incoming-6pn-private-networks/) describes the BPF access control.

## 1. Create the two apps

Use your own Fly login. The [deployment files](https://github.com/shftwst/faff/tree/main/operations/fly/governor)
use these app names. A different runner name requires a reviewed change to
`GOVERNOR_ALLOW_DNS` in `fly.toml`. Recreate an existing runner on the new
network if necessary.

```sh
fly apps create commissaire-governor --network commissaire-private
fly apps create fly-ci-l3-runner --network commissaire-private
fly apps list --json
```

Verify exactly these two apps share `commissaire-private`.

## 2. Keep the volume and deploy token with the governor

Set `REGION` to your Fly region. Store the token where the runner cannot
read it. Keep it out of CI logs and secrets.

```sh
fly volumes create commissaire_data -a commissaire-governor --region "$REGION" --size 1
fly tokens create deploy -a commissaire-governor
```

## 3. Deploy a reviewed release

Set `FAFF_TAG` to a published release tag such as `faff--vX.Y.Z`. Stop if
the checkout contains local changes.

```sh
set -eu
git clone --branch "$FAFF_TAG" --depth 1 https://github.com/shftwst/faff.git governor-release
cd governor-release
test -z "$(git status --porcelain)"
fly deploy . --config operations/fly/governor/fly.toml \
  --dockerfile operations/fly/governor/Dockerfile \
  --build-arg SOURCE_COMMIT="$(git rev-parse HEAD)" \
  --ha=false --no-public-ips
```

The governor generates the signing key on its own volume. Keep
`/data/commissaire` owned by `commissaire`, mode `0700`. Each boot restores
`governor-config.json` from the image, so change the configuration through a
reviewed release.

## 4. Confirm one machine and no public IP

```sh
fly ips list -a commissaire-governor
fly machines list -a commissaire-governor
```

Release any public addresses before continuing. Leave public service
sections out of `fly.toml`.

## 5. Identify the signer

```sh
fly ssh console -a commissaire-governor -C "getent hosts fly-local-6pn"
fly ssh console -a commissaire-governor -C "/opt/commissaire/current/bin/commissaire governor identify --json"
```

Check the private address, `pk_fingerprint` and source commit. If the
listener fails to bind, check the private address in `/etc/hosts` and
configure `GOVERNOR_LISTEN` in the deployment.

## 6. Ask a human to pin the fingerprint

Switch to your own clone of the **target** repository. Set `RUNNER_USER`
to the runner's local OS account. Run as a separate non-root operator.
The runner must have no write access to this clone, Commissaire, `git`,
`gh` or `fly`. Replace `OWNER/NAME` with the target repository.

```sh
commissaire governor pin --fly-app commissaire-governor \
  --runner-user "$RUNNER_USER" --repo OWNER/NAME --dry-run
```

If the checks pass, repeat without `--dry-run`. The command reads the
public key through its own SSH session and opens a pull request for
`.commissaire/trust.toml`. The reviewer should repeat step 5 independently,
compare fingerprints and verify each item below, including step 7.

- The runbook records the Fly documentation on isolation between custom private networks and the operator's 2026-10-14 basis for the same-network question (only the governor and runner apps on the network).
- `fly ips list -a <app>` shows no public address.
- The governor app and the runner app share one custom private network that no other app is on.
- The runner app's machines hold no Fly token that can deploy to, SSH into, or manage volumes of the governor app.
- The governor was deployed from a clean checkout of a release tag.

The runner must not merge this pull request.

## 7. Check the runner's access

```sh
fly secrets list -a fly-ci-l3-runner
fly tokens list
```

Check environment variable names on the runner privately. Remove any
organisation-wide token or credential that violates the two conditions
above. Keep secret values out of logs.

## 8. Connect the job container

The governor accepts the runner app's private addresses. A connection from
the container's own routed address can result in `tcp-refused`.

| Network path | Runner setup |
|---|---|
| IPv6 with NAT | Give the container private DNS and route outbound IPv6 through the runner machine's address. |
| TCP relay | Bind a relay only to the private container bridge. Forward to `commissaire-governor.internal:7650` from the runner. Use the bridge address and port for the endpoint and connection test. |

For IPv6, check from inside the job container. Supply the same environment
variable to the actual job.

```sh
export COMMISSAIRE_GOVERNOR=commissaire-governor.internal:7650
getent ahosts commissaire-governor.internal
timeout 5 bash -c '</dev/tcp/commissaire-governor.internal/7650'
```

## 9. Verify one run

After the trust change merges, [run one ticket](unattended.md#run-one-ticket).

**On the runner**, verify the private evidence for that job. Replace the
run ID, base branch and repository with the values from the job. Expect
`governor` custody at admission and a `pinned` grant.

```sh
run_dir=".faff/runs/replace-with-your-run-id"
commissaire audit verify --run-dir "$run_dir" --base main --repo OWNER/NAME --json
```

**As the governor operator**, check for matching requests from a separate
machine with Fly SSH access. Keep those credentials off the runner.

```sh
fly ssh console -a commissaire-governor -C "tail -n 20 /data/commissaire/governor-log.jsonl"
```

If admission fails with `governor_unreachable: true`, repeat step 8.
Redeploy between firings and re-run the checks in steps 1 and 7 first.
A restart loses in-memory admissions and ledger heads. An active run can
receive `producer-not-admitted` and park as `governor-admission-lost`.
Check the affected run before starting another.

## Optional GitHub App for status checks and trust approvals

**Skip this section on the current build.** Its `governor status` command
does not report `app_token`. Only follow these steps with a release that
supports the `github_app` configuration and reports a token check. Until
then, use the [pull request governance check](governance-check.md).

1. Copy the App's private key to `/data/commissaire/github-app.pem` on the
   governor volume over SFTP as root. Use a regular file owned by
   `commissaire:commissaire`, mode `0600`. A symlink or wrong permissions
   can prevent startup.
2. Add `github_app` to the image's `governor-config.json`. Include the App
   and installation IDs, `"private_key_file": "github-app.pem"` and a
   non-empty `repos` list of `OWNER/NAME@branch` entries. Redeploy the release.
3. Check for `github_app: configured`, `app_token: ok` and the expected
   branch rules. Investigate unknown or failed results before relying on
   the check. The governor needs outbound HTTPS to `api.github.com`.

```sh
fly ssh console -a commissaire-governor -C "/opt/commissaire/current/bin/commissaire governor status --repo OWNER/NAME --base main"
```

To rotate the key, replace the file, use `fly machine restart` with the
machine ID, verify the new token and then revoke the old key. To remove
the integration, redeploy without `github_app` before deleting the file.

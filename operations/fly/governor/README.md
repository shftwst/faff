# Commissaire governor files for Fly

Use these files to run the signing service separately from the factory.
Read [deploy a governor on Fly](../../../docs/guide/governor-on-fly.md)
before creating an app or deploying a new revision. The guide covers
private networking, who controls the key and how to check a signed result.

| File | What to verify |
|---|---|
| [fly.toml](fly.toml) | One machine, a persistent volume at `/data` and no public service. |
| [Dockerfile](Dockerfile) | Root owns the versioned code. The governor runs as the `commissaire` user. |
| [entrypoint.sh](entrypoint.sh) | The key directory is on the volume and the listener allows the intended runner. |
| [governor-config.json](governor-config.json) | The local socket policy is copied to the volume on every start. |

After a deployment, [verify the signer](../../../docs/guide/verify-run-evidence.md#check-the-signer)
against the fingerprint approved on the protected branch.

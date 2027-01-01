#!/usr/bin/env bash
# Run the scripted journeys against this checkout's plugin. CI runs this; so can a contributor, from
# the repository root, on Node 22.18 or later. It starts no model and needs git and jq, and nothing
# from npm. Arguments are passed on (--only NAME, --json, --keep).
set -euo pipefail
cd "$(dirname "$0")/.."
exec node e2e/run.ts journeys "$@"

#!/usr/bin/env bash
# Type-check and test the end-to-end harnesses. CI runs this; so can a contributor, from the
# repository root, on Node 22.18 or later. Needs the plugin's type checker installed:
#   (cd plugin/skills/faff && npm ci)
set -euo pipefail
cd "$(dirname "$0")/.."
plugin/skills/faff/node_modules/.bin/tsc -p e2e/tsconfig.json
plugin/skills/faff/node_modules/.bin/tsc -p e2e/tsconfig.ported.json
node --import ./test/hermetic-env.mjs --test "e2e/**/*.test.ts"

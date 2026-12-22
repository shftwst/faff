#!/usr/bin/env bash
# Install or update the e2e suite on a host reachable over ssh. Usage: install.sh <ssh-host>
# After the first install the host updates itself from test/e2e-suite on origin/main before each run.
set -euo pipefail

host="${1:?usage: install.sh <ssh-host>}"
here="$(cd "$(dirname "$0")" && pwd)"

ssh "$host" 'mkdir -p ~/faff-e2e/{runs,logs,work} ~/.config/systemd/user && rm -rf ~/faff-e2e/suite'
rsync -a --delete --exclude __pycache__ "$here/bin" "$here/scenarios" "$here/baselines" "$here/image" "$here/systemd" "$host:faff-e2e/"
rsync -a "$here/suite.conf" "$here/README.md" "$host:faff-e2e/"
ssh "$host" 'docker build --quiet --tag faff-e2e:node22 ~/faff-e2e/image'
ssh "$host" 'test -d ~/faff-e2e/repo/.git || git clone --quiet git@github.com:shftwst/faff.git ~/faff-e2e/repo'
ssh "$host" 'cp ~/faff-e2e/systemd/faff-e2e* ~/.config/systemd/user/ &&
  systemctl --user daemon-reload &&
  systemctl --user enable --now faff-e2e.timer faff-e2e-local.timer &&
  systemctl --user list-timers "faff-e2e*" --no-pager'

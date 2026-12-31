#!/usr/bin/env bash
# Install or update the e2e suite on a host reachable over ssh. Usage: install.sh <ssh-host>
# After the first install the host updates itself from e2e/host on origin/main before each run.
# The host needs docker, git, flock, the claude CLI, and CLAUDE_CODE_OAUTH_TOKEN in ~/.zshenv; this machine and the host need rsync for the copy below.
set -euo pipefail

host="${1:?usage: install.sh <ssh-host>}"
here="$(cd "$(dirname "$0")" && pwd)"

ssh "$host" 'mkdir -p ~/faff-e2e/{runs,work,host} ~/.config/systemd/user'
rsync -a --delete "$here/" "$host:faff-e2e/host/"
ssh "$host" 'docker build --quiet --tag faff-e2e:node22 ~/faff-e2e/host/image'
ssh "$host" 'test -d ~/faff-e2e/repo/.git || git clone --quiet git@github.com:shftwst/faff.git ~/faff-e2e/repo'
ssh "$host" 'cp ~/faff-e2e/host/systemd/faff-e2e* ~/.config/systemd/user/ &&
  systemctl --user daemon-reload &&
  systemctl --user enable --now faff-e2e.timer faff-e2e-local.timer &&
  systemctl --user list-timers "faff-e2e*" --no-pager'

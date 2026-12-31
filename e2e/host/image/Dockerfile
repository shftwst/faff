# Every step of the daily suite runs in this image. Node 22.18 or later runs the suite's TypeScript
# as it is; jq is what the installed run's fake forge answers `gh --jq` with.
FROM node:22-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends jq && rm -rf /var/lib/apt/lists/*

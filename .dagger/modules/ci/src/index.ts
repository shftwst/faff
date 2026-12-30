import { dag, Workspace, File, Directory, Container } from "@dagger.io/core"
import { object, func } from "@dagger.io/module"

import { focusedFiles, focusedResult, linuxPlatform, selected, serialSuite, shards, totals } from "./feedback.mjs"

const plugin = "plugin/skills/faff"
const exclude = [
  "**/.git", "**/node_modules", "**/.env*", "**/.npmrc", "**/*.pem", "**/*.key",
  "**/.ssh", "**/.aws", "**/.gnupg", "**/.netrc", "**/.docker", "**/.kube",
  "**/id_rsa*", "**/id_ed25519*", "**/credentials*", "**/*.local.yaml", "**/coverage", "**/dist",
  "docs/rfc/ideas", "docs/whitepapers/ideas", "eval/report", "eval/review-bench/results",
]
const images = {
  20: "node:20-bookworm@sha256:8f693eaa7e0a8e71560c9a82b55fd54c2ae920a2ba5d2cde28bac7d1c01c9ba5",
  24: "node:24-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f",
}

function shell(c: Container, script: string) {
  return c.withExec(["bash", "-euo", "pipefail", "-c", script])
}

// Scope the nonce to verification commands, after dependency installation.
function verification(c: Container, fresh: string) {
  return fresh ? c.withEnvVariable("CI_FRESH", fresh) : c
}

function linux(version: 20 | 24, platform: string) {
  return shell(dag.container({platform}).from(images[version]), `
    apt-get update -qq
    apt-get install -qy --no-install-recommends jq ripgrep python3
    mkdir /repo && chown node:node /repo
  `).withWorkdir("/repo").withUser("node").withEnvVariable("HOME", "/home/node")
    .withEnvVariable("TZ", "UTC").withEnvVariable("DOCKER_HOST", "unix:///nonexistent/faff.sock")
}

function snapshot(c: Container) {
  return shell(c, `
    test -d .git || git init -q -b main
    git config user.name "CI fixture"
    git config user.email "ci@example.invalid"
    git add -f . ':!node_modules'
    GIT_AUTHOR_DATE=2020-01-01T00:00:00Z GIT_COMMITTER_DATE=2020-01-01T00:00:00Z git commit --allow-empty -qm snapshot
  `)
}

@object()
export class Ci {
  platform: string
  links: File
  source: Directory
  packages: Directory
  compiler: Directory

  constructor(ws: Workspace, platform = "linux/amd64") {
    this.platform = linuxPlatform(platform)
    this.links = ws.file(".dagger/docs-links.sh")
    this.source = ws.directory("/", {
      include: [
        ".dagger/modules/ci/src/feedback.mjs", "*.md", "LICENSE", "NOTICE", ".gitattributes", ".gitignore", ".githooks", ".github",
        ".mcp.json", ".claude-plugin", ".codex/config.toml", ".release-please-manifest.json",
        "release-please-config.json", "renovate.json", ".faff/config.yaml", ".faff/config.example.yaml",
        ".faff/.gitignore", ".faff/templates", ".faff/anchors", "docs", "eval", "operations", "plugin",
        "records", "scripts", "test", "testdata", "verification", "website",
      ],
      exclude,
    })
    this.packages = ws.directory(plugin, {include: ["package.json", "package-lock.json"]})
    this.compiler = ws.directory(plugin, {include: ["bin", "scripts", "tsconfig.json", "build-manifest.json"], exclude})
  }

  private workspace(version: 20 | 24) {
    // Both suites use the same public history. Never import the caller's .git.
    const history = shell(linux(20, this.platform), `
      git init -q -b main
      git remote add origin https://github.com/shftwst/faff.git
      ancestor=19ada650f848c2f7e4780d76214da497aa06bddc
      fetch_ancestor() { git fetch --quiet --no-tags origin "$ancestor"; }
      fetch_ancestor || { sleep 2; fetch_ancestor; }
      test "$(git rev-parse --verify 'FETCH_HEAD^{commit}')" = "$ancestor"
      git reset --soft "$ancestor"
    `)
    const base = version === 20 ? history : linux(24, this.platform)
      .withDirectory(".git", history.directory(".git"), {owner:"node:node"})
    return snapshot(base.withDirectory(".", this.source, {owner:"node:node"}))
  }

  private focusedTest(c: Container, path: string) {
    return c.withExec(["node", "--import", "./test/hermetic-env.mjs", "--test", "--test-reporter=tap", path]).stdout()
  }

  // Larger selections share one container per runtime. Keep a whole TAP report
  // per file so a skipped or empty file cannot hide behind green neighbours.
  private reports(c: Container, files: string[]) {
    if (files.length <= 6) return (file: string) => this.focusedTest(c, file)
    const result = c.withExec(["bash", "-euo", "pipefail", "-c", `
      printf '%s\\0' "$@" | xargs -0 -n1 -P12 bash -ec '
        tap=/tmp/focused/$1
        mkdir -p "$(dirname "$tap")"
        node --import ./test/hermetic-env.mjs --test --test-reporter=tap "$1" > "$tap" 2>&1 || echo $? > "$tap.status"
      ' test
      for file in "$@"; do
        tap=/tmp/focused/$file
        if test -f "$tap.status"; then
          echo "Failed: $file"
          # Node prints import failures before the failing TAP record.
          grep -m2 -B24 -A24 "^not ok" "$tap" || tail -50 "$tap"
          exit "$(cat "$tap.status")"
        fi
      done
    `, "tests", ...files])
    return (file: string) => result.file("/tmp/focused/" + file).contents()
  }

  @func()
  async testFile(path: string, fresh = ""): Promise<string> {
    selected([path])
    const tap = await this.focusedTest(verification(this.workspace(20), fresh), path)
    if (!totals(tap, path).pass) throw new Error("No passing Node 20 tests in " + path + ". Try feedback for Node 24.")
    return tap
  }

  @func()
  async feedback(paths: string[], fresh = ""): Promise<string> {
    const files = selected(paths)
    const committed = this.reports(verification(this.workspace(20), fresh), files)
    const rebuilt = this.reports(this.rebuiltWorkspace(fresh), files)
    const run = async (path: string) => {
      const [a, b] = await Promise.all([committed(path), rebuilt(path)])
      return focusedResult(path, a, b)
    }
    const [types, results] = await Promise.all([this.typecheck(fresh), focusedFiles(files, run)])
    return [types, "Rebuilt outputs match the input tree", "Focused tests only", ...results].join("\n")
  }

  private runSuite(version: 20 | 24, shard: string, fresh: string, observe = false) {
    if (shard !== "all" && !shards.includes(shard)) throw new Error("Choose all or a shard from 1 to " + shards.length)
    const flags = shard === "all" ? "--test-concurrency=16" : "--test-concurrency=3 --test-shard=" + shard + "/" + shards.length
    const base = version === 20 ? this.workspace(20) : this.compiledWorkspace(fresh)
    let c = verification(base, fresh)
    if (version === 20 && !observe) c = c.withEnvVariable("NODE_V8_COVERAGE", "/tmp/v8")
    const preload = observe ? "--require ./scripts/record-inputs.cjs " : ""
    return shell(c, `
      node ${preload}--import ./test/hermetic-env.mjs --test --test-reporter=tap ${flags} > /tmp/report.tap 2>&1 || {
        grep -A 16 '^not ok' /tmp/report.tap | head -200 || true
        tail -15 /tmp/report.tap
        exit 1
      }
      tail -9 /tmp/report.tap
    `)
  }

  // Separate diagnostic runs. No observation hooks in check, feedback or report.
  @func()
  testInputs(): Directory {
    let inputs = dag.directory()
    for (const version of [20, 24] as const) {
      const result = shell(this.runSuite(version, "all", "", true),
        "node scripts/record-inputs.cjs > /tmp/inputs.json")
      inputs = inputs.withFile("node" + version + ".json", result.file("/tmp/inputs.json"))
    }
    return inputs
  }

  private async suite(version: 20 | 24, shard: string, fresh: string) {
    const output = await this.runSuite(version, shard, fresh).stdout()
    const label = "Node " + version + " shard " + shard
    if (!totals(output, label).pass) throw new Error("No passing tests in " + label)
    return shard === "all" ? output : "Shard " + shard + "\n" + output
  }

  @func()
  report(shard = "all", fresh = "", node = "20"): Directory {
    if (node !== "20" && node !== "24") throw new Error("Choose Node 20 or 24")
    const result = this.runSuite(node === "20" ? 20 : 24, shard, fresh)
    const report = dag.directory().withFile("report.tap", result.file("/tmp/report.tap"))
    return node === "20" ? report.withDirectory("coverage", result.directory("/tmp/v8")) : report
  }

  @func()
  async unit(shard = "all", fresh = ""): Promise<string> {
    return this.suite(20, shard, fresh)
  }

  private toolchain() {
    const base = linux(24, this.platform).withWorkdir("/repo/" + plugin).withDirectory(".", this.packages, {owner:"node:node"})
    const cache = dag.cacheVolume("faff-npm-" + this.platform.replace("/", "-") + "-node24")
    const installed = base.withMountedCache("/home/node/.npm", cache, {owner:"node:node"})
      .withExec(["npm", "ci", "--no-fund", "--no-audit"])
    return installed.withDirectory(".", this.compiler, {owner:"node:node"})
  }

  @func()
  async typecheck(fresh = ""): Promise<string> {
    await verification(this.toolchain(), fresh).withExec(["npx", "tsc", "--noEmit", "-p", "tsconfig.json"]).sync()
    return "TypeScript passed"
  }

  private rebuilt(fresh: string) {
    return shell(verification(snapshot(this.toolchain()), fresh), `
      node -e '
        const fs = require("node:fs")
        const files = require("./tsconfig.json").include
        if (!files.length || files.some(f => !/^bin\\/lib\\/[a-zA-Z0-9_/-]+[.]ts$/.test(f))) throw Error("Expected literal bin/lib TypeScript entries")
        for (const f of files) fs.unlinkSync(f.slice(0,-3)+".js")
        fs.unlinkSync("build-manifest.json")
      '
      npm run build
      git diff --exit-code
      test -z "$(git ls-files -o --exclude-standard -- bin scripts)"
    `)
  }

  @func()
  build(fresh = ""): Directory {
    return this.rebuilt(fresh).directory(".").withoutDirectory(".git").withoutDirectory("node_modules")
  }

  @func()
  async verifyEmit(fresh = ""): Promise<string> {
    await this.rebuilt(fresh).sync()
    return "Rebuilt outputs match the input tree"
  }

  private rebuiltWorkspace(fresh: string) {
    const c = this.workspace(24).withDirectory(plugin, this.build(fresh), {owner:"node:node"})
      .withDirectory(plugin + "/node_modules", this.toolchain().directory("node_modules"), {owner:"node:node"})
    return verification(c, fresh)
  }

  private compiledWorkspace(fresh: string) {
    return shell(this.rebuiltWorkspace(fresh), `
      node --test --test-reporter=tap test/check-no-boundary-cast.test.mjs test/ts-equivalence.test.mjs > /tmp/floor.tap || { cat /tmp/floor.tap; exit 1; }
      grep -qx '# skipped 0' /tmp/floor.tap
      grep -Eq '^# pass [1-9][0-9]*$' /tmp/floor.tap
    `)
  }

  @func()
  async compilerTests(fresh = ""): Promise<string> {
    return this.compiledWorkspace(fresh).file("/tmp/floor.tap").contents()
  }

  @func()
  async sourceTests(shard = "all", fresh = ""): Promise<string> {
    return this.suite(24, shard, fresh)
  }

  @func()
  async validate(fresh = ""): Promise<string> {
    const c = this.workspace(20).withFile("/tmp/docs-links.sh", this.links)
    return shell(verification(c, fresh), `
      faff() { node plugin/skills/faff/bin/faff "$@"; }
      faff validate-adapters
      faff lint-refs
      bash /tmp/docs-links.sh
      faff lint-cli-doc
      repo="$PWD"
      tmp=$(mktemp -d)
      mkdir -p "$tmp/.faff"
      cp .faff/config.example.yaml "$tmp/.faff/config.yaml"
      (cd "$tmp" && node "$repo/plugin/skills/faff/bin/faff" config dump >/dev/null)
      faff adr validate
      faff prdr validate
      faff regions check
      faff rule-inventory check
      faff regions selftest --region factory
      faff regions selftest --region governance
      faff lint-cli-coverage
      node plugin/skills/faffter-noon-evaluate/evaluate-call.mjs --selftest
      node eval/size-census.mjs --gate --against eval/baselines/prompt-size.json
    `).stdout()
  }

  @func()
  async check(fresh = "", serial = false): Promise<string> {
    if (serial) {
      const checks = [await this.typecheck(fresh), await this.verifyEmit(fresh), await this.validate(fresh)]
      const unit = await serialSuite((shard: string) => this.unit(shard, fresh))
      const source = await serialSuite((shard: string) => this.sourceTests(shard, fresh))
      return [...checks, "Node 20", unit, "Node 24", source].join("\n")
    }
    // Node 20 checks committed JS and does not depend on the Node 24 rebuild.
    const unit = this.unit("all", fresh)
    const source = async () => {
      const checks = await Promise.all([this.typecheck(fresh), this.verifyEmit(fresh), this.validate(fresh)])
      const tests = await this.sourceTests("all", fresh)
      return {checks, tests}
    }
    const [committed, rebuilt] = await Promise.allSettled([unit, source()])
    if (committed.status === "rejected" || rebuilt.status === "rejected") {
      throw new Error([
        committed.status === "rejected" ? "Node 20: " + committed.reason : "",
        rebuilt.status === "rejected" ? "Validation or Node 24: " + rebuilt.reason : "",
      ].filter(Boolean).join("\n"))
    }
    return [...rebuilt.value.checks, "Node 20", committed.value, "Node 24", rebuilt.value.tests].join("\n")
  }
}

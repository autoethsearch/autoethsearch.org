import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const script = resolve("scripts/participant/check-fork.sh");
const release = "protocol-v1.2.1.txt";
const base = { id: 1494257570, full_name: "leansphincs/sphincs.review", fork: false, permissions: { admin: false } };
const fork = { id: 42, full_name: "reader/contributions", fork: true, owner: { login: "reader", type: "User" },
  parent: base, permissions: { admin: true, push: true } };
const branch = "t/TASK-000017/000003";
const url = "https://github.com/reader/contributions.git";
const tmp: string[] = [];
afterEach(() => { for (const dir of tmp.splice(0)) rmSync(dir, { recursive: true, force: true }); });

// Never call GitHub or a real push. Exercise the exact gh --jq filters on synthetic API replies.
function run(options: { upstream?: unknown; repo?: unknown; login?: string; signedOut?: boolean; args?: string[];
  origin?: string; pushUrls?: readonly string[]; rewrite?: boolean; failApi?: boolean; current?: string } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "participant check "));
  tmp.push(cwd);
  const env = {
    PATH: cwd + ":" + process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1",
    GH_LOGIN: options.login ?? "reader", GH_UP: JSON.stringify(options.upstream ?? base),
    GH_FORK: JSON.stringify(options.repo ?? fork), SIGNED_OUT: options.signedOut ? "1" : "0",
    FAIL_API: options.failApi ? "1" : "0",
  };
  const git = (args: string[]) => {
    const r = spawnSync("git", args, { cwd, env, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  git(["init", "-q", "-b", options.current ?? branch]);
  git(["remote", "add", "origin", options.origin ?? url]);
  for (const u of options.pushUrls ?? []) git(["config", "--add", "remote.origin.pushurl", u]);
  if (options.rewrite) git(["config", "url.https://github.com/leansphincs/.pushInsteadOf", "https://github.com/reader/"]);
  const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(cwd, "gh"), `#!/bin/sh
set -eu
[ "$GH_HOST" = github.com ]
if [ "$1" = auth ]; then
  echo "synthetic-private-output" >&2
  [ "$SIGNED_OUT" = 0 ]
  exit
fi
[ "$1" = api ] && [ "$2" = --hostname ] && [ "$3" = github.com ] && [ "$5" = --jq ] || exit 2
case "$4" in
  user) jq -n --arg login "$GH_LOGIN" '{login:$login}' ;;
  repos/leansphincs/sphincs.review) echo "$GH_UP" ;;
  repos/reader/contributions) echo "$GH_FORK" ;;
  *) exit 2 ;;
esac | jq -r "$6"
[ "$FAIL_API" = 0 ]
`, { mode: 0o700 });
  writeFileSync(join(cwd, "git"), `#!/bin/sh
case "$1" in
  remote|branch|check-ref-format) exec "$REAL_GIT" "$@" ;;
  *) printf 'intercepted %s\\n' "$*" ;;
esac
`, { mode: 0o700 });
  const result = spawnSync("sh", [script, "reader", "contributions", ...(options.args ?? [])],
    { cwd, env: { ...env, REAL_GIT: realGit }, encoding: "utf8" });
  expect(result.stderr).not.toContain("synthetic-private-output");
  return result;
}

describe("participant fork guard", () => {
  it("uses the reviewed block verbatim in the draft or signed release", () => {
    const text = (dir: string) => readFileSync(resolve("protocol", dir, release), "utf8");
    const protocol = text(existsSync(resolve("protocol", "versions", release)) ? "versions" : "drafts");
    expect(protocol.split("----- BEGIN FORK CHECK -----\n")[1]?.split("----- END FORK CHECK -----")[0])
      .toBe(readFileSync(script, "utf8"));
    expect(protocol).toContain("First pass 4.1 and the chosen check (4.5 or 4.6)");
    const digest = createHash("sha256").update(readFileSync("scripts/participant/maintainer.py")).digest("hex");
    expect(protocol).toContain("     " + digest + "\n");
  });
  it("checks restricted participation and transfers real objects between offline Git repositories", () => {
    const r = spawnSync("python3", ["-IB", "scripts/test/maintainer_participation.py"], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain("OK");
  }, 30_000);
  it("checks a renamed fork before leasing without pushing", () => {
    const r = run();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toBe("");
  });
  const upstreamUrl = "https://github.com/leansphincs/sphincs.review.git";
  it.each([
    ["signed out", { signedOut: true }], ["wrong login", { login: "someone-else" }],
    ["upstream administrator", { upstream: { ...base, permissions: { admin: true } } }],
    ["unknown access", { upstream: { ...base, permissions: {} } }],
    ["API error after output", { failApi: true }],
    ["former personal URL redirects to upstream", { repo: base }],
    ["upstream id on a claimed fork", { repo: { ...fork, id: base.id } }],
    ["different owner", { repo: { ...fork, owner: { login: "other", type: "User" } } }],
    ["renamed repository", { repo: { ...fork, full_name: "reader/other" } }],
    ["wrong parent", { repo: { ...fork, parent: { ...base, id: 1 } } }],
    ["missing parent", { repo: { ...fork, parent: undefined } }],
    ["read only", { repo: { ...fork, permissions: { push: false } } }],
    ["wrong fetch target", { origin: upstreamUrl, pushUrls: [url] }],
    ["push override", { pushUrls: [upstreamUrl] }],
    ["multiple destinations", { pushUrls: [url, upstreamUrl] }],
    ["rewritten destination", { rewrite: true }],
    ["wrong local branch", { current: "main" }],
  ] as const)("blocks %s before invoking push", (_, opts) => {
    const r = run({ ...opts, args: [branch] });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe("");
  });
  it("pins creation and corrections to the verified fork and expected head", () => {
    for (const old of ["", "a".repeat(40)]) {
      const r = run({ args: old ? [branch, old] : [branch] });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain("http.followRedirects=false");
      expect(r.stdout).toContain("gh auth git-credential");
      expect(r.stdout).toContain("--force-with-lease=refs/heads/" + branch + ":" + old + " origin HEAD:refs/heads/" + branch);
    }
  });
  it.each([["main"], ["m/admin"], [branch, "abc"]])("rejects unsafe push arguments %s", (...args) => {
    const r = run({ args });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe("");
  });
});

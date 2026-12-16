import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { participation } from "../../site/src/lib/participation.ts";

const script = resolve("scripts/participant/check-fork.sh");
const release = "protocol-v1.2.8.txt";
const forkFlags = ["--clone=false"];
const base = { id: 1494257570, full_name: "autoethsearch/autoethsearch.org", fork: false, permissions: { admin: false } };
const fork = { id: 42, full_name: "reader/contributions", fork: true, owner: { login: "reader", id: 21, type: "User" },
  parent: base, permissions: { admin: true, push: true } };
const branch = "t/TASK-000017/000003";
const url = "https://github.com/reader/contributions.git";
const admin = { ...base, permissions: { admin: true } };
const maintainer = { upstream: admin };
const sha = "b".repeat(40);
const pr = { number: 31, state: "open", user: { login: "reader", id: 21 }, base: { repo: base, ref: "main" },
  head: { repo: fork, ref: branch, sha } };
const verify = [branch, "--verify-pr", "31"];
const tmp: string[] = [];
afterEach(() => { for (const dir of tmp.splice(0)) rmSync(dir, { recursive: true, force: true }); });

// Never call GitHub or a real push. Exercise the exact gh --jq filters on synthetic API replies.
function run(options: { upstream?: unknown; repo?: unknown; login?: string; signedOut?: boolean; args?: readonly string[];
  pr?: unknown; remoteSha?: string;
  origin?: string; pushUrls?: readonly string[]; rewrite?: boolean; failApi?: boolean; current?: string } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "participant check "));
  tmp.push(cwd);
  const env = {
    PATH: cwd + ":" + process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1",
    GH_LOGIN: options.login ?? "reader", GH_UP: JSON.stringify(options.upstream ?? base),
    GH_FORK: JSON.stringify(options.repo ?? fork), SIGNED_OUT: options.signedOut ? "1" : "0",
    FAIL_API: options.failApi ? "1" : "0",
    GH_REMOTE_SHA: options.remoteSha ?? sha,
    GH_PR: JSON.stringify(options.pr ?? pr),
  };
  const git = (args: string[]) => {
    const r = spawnSync("git", args, { cwd, env, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  git(["init", "-q", "-b", options.current ?? branch]);
  git(["remote", "add", "origin", options.origin ?? url]);
  for (const u of options.pushUrls ?? []) git(["config", "--add", "remote.origin.pushurl", u]);
  if (options.rewrite) git(["config", "url.https://github.com/autoethsearch/.pushInsteadOf", "https://github.com/reader/"]);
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
  user) jq -n --arg login "$GH_LOGIN" '{login:$login, type:"User", id:21}' ;;
  repos/autoethsearch/autoethsearch.org) echo "$GH_UP" ;;
  repos/reader/contributions) echo "$GH_FORK" ;;
  repos/reader/contributions/git/ref/heads/${branch}) jq -n --arg sha "$GH_REMOTE_SHA" '{ref:"refs/heads/${branch}",object:{sha:$sha}}' ;;
  repos/autoethsearch/autoethsearch.org/pulls/31) echo "$GH_PR" ;;
  *) exit 2 ;;
esac | jq -r "$6"
[ "$FAIL_API" = 0 ]
`, { mode: 0o700 });
  writeFileSync(join(cwd, "git"), `#!/bin/sh
case "$1" in
  remote|branch|check-ref-format) exec "$REAL_GIT" "$@" ;;
  rev-parse) echo "${sha}" ;;
  *) printf 'intercepted %s\\n' "$*" ;;
esac
`, { mode: 0o700 });
  const result = spawnSync("sh", [script, "reader", "contributions", ...(options.args ?? [])],
    { cwd, env: { ...env, REAL_GIT: realGit }, encoding: "utf8" });
  expect(result.stderr).not.toContain("synthetic-private-output");
  return result;
}

describe("participant fork guard", () => {
  it("offers automatic submission only after explicit consent under a signed supporting protocol", () => {
    const current = readFileSync(resolve("protocol/versions/protocol-v1.2.1.txt"), "utf8");
    const dir = existsSync(resolve("protocol", "versions", release)) ? "versions" : "drafts";
    const next = readFileSync(resolve("protocol", dir, release), "utf8");
    const legacy = { sharedCli: false, automaticDefault: false };
    expect(participation(current, true)).toEqual(legacy);
    expect(participation(next, false)).toEqual(legacy);
    expect(participation(null, false)).toEqual(legacy);
    expect(participation(next, true)).toEqual({ sharedCli: true, automaticDefault: true });
    expect(next).toContain("silence or an unclear reply is not consent");
    expect(next).toContain("yes, review results");
    expect(next).toContain("wait for approval before any public push or submission");
  });
  it("uses the reviewed block verbatim in the draft or signed release", () => {
    const text = (dir: string) => readFileSync(resolve("protocol", dir, release), "utf8");
    const protocol = text(existsSync(resolve("protocol", "versions", release)) ? "versions" : "drafts");
    expect(protocol.split("----- BEGIN FORK CHECK -----\n")[1]?.split("----- END FORK CHECK -----")[0])
      .toBe(readFileSync(script, "utf8"));
    expect(protocol).toContain("First pass 4.1 and the chosen check (4.5 or 4.6)");
    expect(protocol).toContain("The normal contributor flow is open to everyone");
    const forkCommands = protocol.split("\n").map(line => line.trim()).filter(line => line.startsWith("gh repo fork "));
    expect(forkCommands).toEqual(["gh repo fork autoethsearch/autoethsearch.org " + forkFlags.join(" ")]);
    expect(protocol).toContain("gh pr create --repo autoethsearch/autoethsearch.org");
    expect(protocol).not.toContain("--fork-only");
    const digest = createHash("sha256").update(readFileSync("scripts/participant/maintainer.py")).digest("hex");
    expect(protocol).toContain("     " + digest + "\n");
  });
  it("passes gh flag validation before repository parsing", ({ skip }) => {
    // A malformed repository stops gh after flag validation, before it can
    // contact GitHub. Never execute a command extracted from protocol text.
    const cwd = mkdtempSync(join(tmpdir(), "fork-args-"));
    tmp.push(cwd);
    const result = spawnSync("gh", ["repo", "fork", "invalid", ...forkFlags], {
      cwd, encoding: "utf8", timeout: 5000,
      env: { PATH: process.env.PATH, HOME: cwd, GH_CONFIG_DIR: cwd, GH_TOKEN: "fixture",
        GH_NO_UPDATE_NOTIFIER: "1", GH_NO_EXTENSION_UPDATE_NOTIFIER: "1", GH_PROMPT_DISABLED: "1" },
    });
    if (result.error && "code" in result.error && result.error.code === "ENOENT") skip("GitHub CLI is not installed");
    if (result.error) throw result.error;
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/OWNER\/REPO/);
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
  it("rejects the old organization even with the correct numeric ID", () => {
    const former = { ...base, full_name: "leansphincs/sphincs.review" };
    for (const opts of [{ upstream: former }, { repo: { ...fork, parent: former } },
      { args: verify, pr: { ...pr, base: { ...pr.base, repo: former } } }]) {
      const result = run({ args: [branch], ...opts });
      expect(result.status).not.toBe(0);
      expect(result.stdout).toBe("");
    }
  });
  const upstreamUrl = "https://github.com/autoethsearch/autoethsearch.org.git";
  it.each([base, admin])("uses the same fork, push and PR checks with permissions $permissions", (upstream) => {
    const check = run({ upstream });
    expect(check.status, check.stderr).toBe(0);
    expect(check.stdout).toBe("");
    const push = run({ upstream, args: [branch] });
    expect(push.status, push.stderr).toBe(0);
    expect(push.stdout).toContain("http.followRedirects=false");
    expect(push.stdout).toContain("--force-with-lease=refs/heads/" + branch + ": origin " + sha + ":refs/heads/" + branch);
    const result = run({ upstream, args: verify });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe("https://github.com/autoethsearch/autoethsearch.org/pull/31");
  });
  it("stops on an unexpected remote commit after a single push", () => {
    const r = run({ ...maintainer, remoteSha: "a".repeat(40), args: [branch] });
    expect(r.status).not.toBe(0);
    expect(r.stdout.match(/intercepted/g)).toHaveLength(1);
    expect(r.stderr).toContain("do not retry");
  });
  it.each([
    ["different owner ID", { repo: { ...fork, owner: { ...fork.owner, id: 7 } } }],
    ["redirect to upstream", { repo: base }], ["rewritten URL", { rewrite: true }],
    ["wrong parent", { repo: { ...fork, parent: { ...base, id: 2 } } }],
    ["wrong upstream", { upstream: { ...admin, id: 2 } }], ["unknown access", { upstream: { ...base, permissions: {} } }],
    ["invalid flag type", { upstream: { ...base, permissions: { admin: "false" } } }],
    ["unexpected characters", { current: "t/test#other", args: ["t/test#other"] }],
    ["push override", { pushUrls: [upstreamUrl] }], ["platform branch", { args: ["m/admin"] }],
    ["missing PR number", { args: [branch, "--verify-pr"] }], ["invalid number", { args: [branch, "--verify-pr", "31/merge"] }],
  ] as const)("blocks administrator %s before a push", (_, opts) => {
    const result = run({ ...maintainer, args: [branch], ...opts });
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");
  });
  it.each([
    ["closed", { state: "closed" }], ["wrong number", { number: 32 }], ["other author", { user: { login: "other", id: 21 } }],
    ["wrong author ID", { user: { login: "reader", id: 1 } }],
    ["wrong commit", { head: { ...pr.head, sha: "c".repeat(40) } }],
    ["wrong branch", { head: { ...pr.head, ref: "main" } }], ["wrong fork", { head: { ...pr.head, repo: base } }],
    ["replaced fork", { head: { ...pr.head, repo: { ...fork, id: 12345 } } }],
    ["wrong base", { base: { ...pr.base, ref: "other" } }], ["wrong project", { base: { ...pr.base, repo: fork } }],
  ] as const)("never returns a link for a %s PR", (_, override) => {
    const result = run({ ...maintainer, args: verify, pr: { ...pr, ...override } });
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");
  });
  it.each([
    ["signed out", { signedOut: true }], ["wrong login", { login: "someone-else" }],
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
      expect(r.stdout).toContain("--force-with-lease=refs/heads/" + branch + ":" + old + " origin " + sha + ":refs/heads/" + branch);
    }
  });
  it.each([["main"], ["m/admin"], [branch, "abc"]])("rejects unsafe push arguments %s", (...args) => {
    const r = run({ args });
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe("");
  });
});

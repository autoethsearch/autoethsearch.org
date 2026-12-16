// Run from a trusted checkout. All remote operations are reads. Never check out a PR.
import { execFileSync } from "node:child_process";
import { parse } from "yaml";
import { pilotReport, type PilotInput } from "../../infra/lambdas/hygiene/pilot.ts";

const repo = "autoethsearch/autoethsearch.org";
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });
const read = <T>(...args: string[]): T => JSON.parse(execFileSync("gh", ["api", "--hostname", "github.com", ...args], { encoding: "utf8" }));
const query = `query($n:Int!){repository(owner:"autoethsearch",name:"autoethsearch.org"){
  databaseId ref(qualifiedName:"refs/heads/main"){target{oid}}
  pullRequest(number:$n){
    state isDraft baseRefName baseRefOid headRefName headRefOid changedFiles
    headRepository{databaseId} author{login ... on User{databaseId}}
    commits(last:1){totalCount nodes{commit{oid signature{isValid state signer{databaseId}}}}}
    latestReviews(first:100){pageInfo{hasNextPage} nodes{state}}
    labels(first:100){pageInfo{hasNextPage} nodes{name}}
  }
}}`;
interface Page<T> { pageInfo: { hasNextPage: boolean }; nodes: T[] }
interface Snapshot {
  databaseId: number;
  ref: { target: { oid: string } };
  pullRequest: {
    state: string; isDraft: boolean; headRepository: { databaseId: number };
    baseRefName: string; baseRefOid: string; headRefName: string; headRefOid: string; changedFiles: number;
    author: { login: string; databaseId: number };
    commits: { totalCount: number; nodes: { commit: { oid: string; signature: {
      isValid: boolean; state: string; signer: { databaseId: number } | null;
    } | null } }[] };
    latestReviews: Page<{ state: string }>; labels: Page<{ name: string }>;
  };
}

function snapshot(n: string) {
  const result = read<{ data: { repository: Snapshot }; errors?: unknown }>("graphql", "-f", "query=" + query, "-F", "n=" + n);
  if (result.errors) throw new Error("incomplete response");
  return result.data.repository;
}

function files(base: string, head: string): PilotInput["files"] {
  if (git("show", "-s", "--format=%P", head).trim() !== base) throw new Error("not a direct child");
  const parts = git("diff-tree", "--no-commit-id", "--no-renames", "--raw", "--no-abbrev", "-r", "-z", base, head).split("\0");
  const result: PilotInput["files"] = [];
  for (let i = 0; i < parts.length - 1; i += 2) {
    const m = /^:100644 100644 [a-f0-9]{40} ([a-f0-9]{40}) M$/.exec(parts[i]!);
    if (!m) throw new Error("unsupported tree entry");
    const bytes = Number(git("cat-file", "-s", m[1]!));
    if (bytes > 1_000_000) throw new Error("oversize");
    const blob = execFileSync("git", ["cat-file", "blob", m[1]!]);
    result.push({ path: parts[i + 1]!, status: "modified", bytes, binary: blob.includes(0) });
  }
  return result;
}

interface Check { name: string; app: { id: number }; head_sha: string; conclusion: string; output: { summary: string } }
function gateFor(head: string): PilotInput["gate"] {
  const response = read<{ total_count: number; check_runs: Check[] }>("repos/" + repo + "/commits/" + head + "/check-runs?per_page=100");
  const checks = response.check_runs;
  const gates = checks.filter(c => c.name === "sphincs-gate");
  const gate = gates[0];
  const expected = ["```", "status: failure", "reasons: platform-approval-required", "errors: 0", "flags: 0", "```"].join("\n");
  if (checks.length !== response.total_count || checks.some(c => c.head_sha !== head)
    || gates.length !== 1 || !gate || gate.app.id !== 6187302 || gate.conclusion !== "failure"
    || gate.output.summary !== expected
    || checks.some(c => c !== gate && !["skipped", "success", "neutral"].includes(c.conclusion))
    || !["check", "record-pr", "infra", "CodeQL"].every(name => checks.some(c => c.name === name
      && c.app.id === (name === "CodeQL" ? 57789 : 15368) && c.conclusion === "success"))) {
    throw new Error("checks incomplete or gate is not waiting solely for approval");
  }
  return { reasons: ["platform-approval-required"], summary: { head_sha: head, status: "failure",
    reasons: ["platform-approval-required"], error_count: 0, flag_count: 0 } };
}

function report(n: string, start: number) {
  const s = snapshot(n), p = s.pullRequest, head = p.headRefOid, main = s.ref.target.oid;
  if (![head, main].every(x => /^[0-9a-f]{40}$/.test(x)) || !/^[a-zA-Z0-9-]+$/.test(p.author.login)) throw new Error("invalid identity");
  const roster: { maintainers: { id: number; login: string }[] } = parse(git("show", main + ":governance/maintainers.yaml"));
  const member = read<{ state: string }>("orgs/autoethsearch/teams/maintainers/memberships/" + p.author.login);
  const commit = p.commits.nodes[0]!.commit;
  const sig = commit.signature;
  const result = pilotReport({
    start, now: Date.now(), repo: s.databaseId, headRepo: p.headRepository.databaseId,
    open: p.state === "OPEN", ready: p.isDraft === false, author: p.author.databaseId,
    roster: roster.maintainers.some(m => m.id === p.author.databaseId && m.login === p.author.login),
    activeMember: member.state === "active",
    signer: sig?.isValid === true && sig.state === "VALID" ? sig.signer?.databaseId ?? null : null,
    signedHead: commit.oid, head, main, base: p.baseRefOid, baseRef: p.baseRefName, branch: p.headRefName,
    commitCount: p.commits.totalCount, changedFiles: p.changedFiles,
    changesRequested: p.latestReviews.pageInfo.hasNextPage !== false || p.latestReviews.nodes.some(r => r.state === "CHANGES_REQUESTED"),
    held: p.labels.pageInfo.hasNextPage !== false || p.labels.nodes.some(l => l.name !== "kind:platform"),
    files: files(main, head), gate: gateFor(head),
  });
  if (JSON.stringify(snapshot(n)) !== JSON.stringify(s) || Date.now() >= result.expires) throw new Error("stale");
  return { ...result, pr: n, main, head };
}

const [, , pr, date] = process.argv;
if (!pr || !/^[1-9][0-9]*$/.test(pr) || !date || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(date)
  || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString() !== date.slice(0, -1) + ".000Z") {
  throw new Error("usage: bun scripts/ops/maintainer-pilot.ts PR START_UTC");
}
try {
  console.log(JSON.stringify(report(pr, Date.parse(date))));
} catch {
  console.log(JSON.stringify({ mode: "shadow", pr, candidate: false, reasons: ["unverified-or-inapplicable"] }));
  process.exitCode = 1;
}

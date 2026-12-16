import { expect, it } from "vitest";
import { loadPolicy } from "../../../checker/src/policy.ts";
import { signedMaintainerHead } from "../hygiene/development.ts";
import { evaluateGate, type GateInput } from "../hygiene/gate.ts";

const base = "a".repeat(40), head = "b".repeat(40);
const author = { databaseId: 84518844, login: "0xFredrik" };
const pr = { developmentBase: { ref: "main", sha: base }, number: 5, head_ref: "m/board", head_sha: head, sameRepository: true,
  title: "site: improve board", body: "platform", state: "open", author_id: author.databaseId, author_login: author.login, changed_files: 1 };

function fixture() {
  const repository = { databaseId: 1494257570, ref: { target: { oid: base } }, pullRequest: {
    author, state: "OPEN", isDraft: false, headRepository: { databaseId: 1494257570 },
    headRefName: pr.head_ref, baseRefName: "main", baseRefOid: base, headRefOid: head, changedFiles: 1,
    commits: { totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null as string | null }, nodes: [{ commit: { oid: head,
      signature: { isValid: true, state: "VALID", signer: { databaseId: author.databaseId } } } }] },
    latestOpinionatedReviews: { pageInfo: { hasNextPage: false }, nodes: [] as { state: string }[] },
  } };
  const governance = { badges: [], exceptions: [], conflicts: [], maintainers: [
    { id: author.databaseId, login: author.login, since: "", reason: "", granted_by: "" },
  ] };
  const reader = { repo: "autoethsearch/autoethsearch.org", graphql: async <T>() => ({ repository }) as T };
  return { reader, governance, repository, p: repository.pullRequest, check: (commits?: string[]) => signedMaintainerHead(reader, { sha: base, governance }, pr, commits) };
}

it("binds the signature, roster, PR, outstanding reviews and main policy to the current head", async () => {
  expect(await fixture().check()).toBe(true);
  const changes: ((f: ReturnType<typeof fixture>) => void)[] = [
    f => { f.p.isDraft = true; }, f => { f.p.state = "CLOSED"; }, f => { f.p.headRefOid = base; },
    f => { f.p.commits.nodes[0]!.commit.signature.isValid = false; },
    f => { f.p.commits.nodes[0]!.commit.signature.signer.databaseId = 2; },
    f => { f.p.commits.totalCount = 2; }, f => { f.p.headRepository.databaseId = 2; },
    f => { f.p.latestOpinionatedReviews.nodes.push({ state: "CHANGES_REQUESTED" }); },
    f => { f.p.latestOpinionatedReviews.pageInfo.hasNextPage = true; },
    f => { f.repository.ref.target.oid = head; }, f => { f.governance.maintainers = []; },
    f => { f.reader.graphql = async () => { throw new Error("unavailable"); }; },
  ];
  for (const change of changes) {
    const f = fixture();
    change(f);
    expect(await f.check()).toBe(false);
  }
});

it("checks a feature target independently of the trusted main policy", async () => {
  const f = fixture();
  const target = { ref: "m/ethereum-autoresearch", sha: "c".repeat(40) };
  const check = () => signedMaintainerHead(f.reader, { sha: base, governance: f.governance }, { ...pr, developmentBase: target });
  expect(await check()).toBe(false);
  f.p.baseRefName = target.ref;
  f.p.baseRefOid = target.sha;
  expect(await check()).toBe(true);
  f.p.baseRefOid = base;
  expect(await check()).toBe(false);
  f.p.baseRefOid = target.sha;
  f.p.baseRefName = "another";
  expect(await check()).toBe(false);
  f.p.baseRefName = target.ref;
  f.repository.ref.target.oid = target.sha;
  expect(await check()).toBe(false);
});

const policy = loadPolicy(new URL("../../..", import.meta.url).pathname);
const change = { path: "api/src/auth.ts", status: "modified" as const, bytes: 42 };
const input: GateInput = {
  event: "pull_request", pr: { ...pr, branch: pr.head_ref }, author: { maintainer: true, tier: "T1", open_prs: 1 },
  sameRepository: true, verifiedDevelopmentHead: true, files: [change], filesIncomplete: false, contents: {},
  treeIssues: [], approvals: [], lease: { status: "none" },
  commits: [{ sha: head, message: "site: improve board\n\nAgent: codex/gpt-6\nTask: none\nSigned-off-by: A <a@users.noreply.github.com>\n" }],
};
const active = { ...policy, paths: { ...policy.paths, maintainer_development: true } };

it("allows platform work without recording approval and respects rollback", () => {
  expect(evaluateGate(input, active)).toMatchObject({ conclusion: "success", notes: ["maintainer-development"] });
  for (const value of [false, undefined, "true"]) {
    expect(evaluateGate(input, { ...policy, paths: { ...policy.paths, maintainer_development: value } }).reasons)
      .toContain("platform-approval-required");
  }
  const plain = { ...input, pr: { ...input.pr, branch: "theme", body: "" },
    files: [{ ...change, path: "autoresearch/public/theme.js" }],
    commits: [{ sha: base, message: "Add theme" }, { sha: head, message: "Fix toggle" }] };
  expect(evaluateGate(plain, active)).toMatchObject({ conclusion: "success", notes: ["maintainer-development"] });
  expect(evaluateGate(plain, { ...policy, paths: { ...policy.paths, maintainer_development: false } }).conclusion).toBe("failure");
});

it("retains review for unverified branches, records, mixed PRs and rename sources", () => {
  for (const fields of [
    { sameRepository: false }, { verifiedDevelopmentHead: false }, { filesIncomplete: true },
    { author: { ...input.author, maintainer: false } }, { author: { ...input.author, unverified: true } },
    ...["findings/FND-000001/finding.md", "reviews/REV-000001.md", "decisions/test.md", "baseline/R1/README.md",
      "tasks/TASK-000001.md", "findings/FND-000001/decisions/x.md"].map(path => ({ files: [change, { ...change, path }] })),
    { files: [{ ...change, status: "renamed" as const, previous: "reviews/REV-000002.md" }] },
  ]) expect(evaluateGate({ ...input, ...fields }, active).reasons).toContain("platform-approval-required");
});


it("checks earlier signatures and the exact list of commits across pages", async () => {
  const prior = "c".repeat(40);
  const f = fixture();
  f.p.commits.totalCount = 2;
  const first = structuredClone(f.repository);
  const commits = first.pullRequest.commits;
  commits.nodes[0]!.commit.oid = prior;
  commits.pageInfo = { hasNextPage: true, endCursor: "first" };
  f.reader.graphql = async <T>(_q?: string, vars?: { after?: string }) =>
    ({ repository: vars?.after === "first" ? f.repository : first }) as T;
  expect(await f.check([prior, head])).toBe(true);
  expect(await f.check([base, head])).toBe(false);
  commits.nodes[0]!.commit.signature.signer.databaseId = 2;
  expect(await f.check([prior, head])).toBe(false);
  commits.nodes[0]!.commit.signature.signer.databaseId = author.databaseId;
  commits.pageInfo.hasNextPage = false;
  expect(await f.check([prior, head])).toBe(false);
});

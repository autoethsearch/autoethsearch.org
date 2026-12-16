import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { loadPolicy } from "../../../checker/src/policy.ts";
import type { PrFile } from "../../../checker/src/pr.ts";
import { prepare } from "../../../scripts/ops/advance-baseline.ts";
import { loadPins } from "../../../scripts/ops/upstream-drift.ts";
import { expectedBaseline } from "../hygiene/baseline.ts";
import { evaluatePr, type HygieneDeps, type PrDetails } from "../hygiene/handler.ts";
import type { FetchLike } from "../lib/ports.ts";

const root = resolve(import.meta.dirname, "../../..");
const { pins } = loadPins(root);
const base = "a".repeat(40), upstream = "b".repeat(40), tree = "c".repeat(40), head = "d".repeat(40);
const branch = "m/upstream-" + upstream.slice(0, 12);
const paths = new Set([...pins.flatMap(p => Object.keys(p.paths)), "formal/Proof/Additional.lean"]);
const listing = { sha: tree, truncated: false, tree: [...paths].map(path => ({ type: "blob", mode: "100644", path, sha: "e".repeat(40) })) };
const commit = { sha: upstream, committer: { date: "2026-12-19T23:59:59Z" }, tree: { sha: tree } };
const ref = { ref: "refs/heads/main", object: { type: "commit", sha: upstream } };
const api = "https://api.github.com/repos/ethereum/lean-sphincs/git/";
const candidate = prepare(root, args => JSON.stringify(args.at(-1)?.endsWith("/commits/main") ? { sha: upstream, commit } : listing), "2026-12-20");
const policy = loadPolicy(root);

function fixture() {
  const pr: PrDetails = {number: 7, developmentBase: {ref: "main", sha: "a".repeat(40)}, head_sha: head, head_ref: branch, author_id: 1, author_login: "maintainer",
    title: "baseline: prepare next revision", body: "Mechanical baseline proposal", state: "open", changed_files: 65, sameRepository: true};
  const files: PrFile[] = [...candidate].map(([path, text]) => ({
    path, status: path === "README.md" || path === "baseline/CURRENT" ? "modified" : "added", bytes: Buffer.byteLength(text),
  }));
  const contents = new Map(candidate);
  const responses: unknown[] = [ref, commit, listing];
  const read = vi.fn<FetchLike>(async () => Response.json(responses.shift()));
  const getCommitParents = vi.fn(async () => [base]);
  const archive = vi.fn(async () => root);
  const commits = [{sha:head, message:pr.title + "\n\nAgent: baseline scheduler/none\nTask: none\nSigned-off-by: A <a@users.noreply.github.com>\n"}];
  const unexpected = async (): Promise<never> => { throw Error("Unexpected call"); };
  const deps: HygieneDeps = {
    policy: { ...policy, paths: { ...policy.paths, maintainer_development:true } },
    github: {
      getPr: async () => pr, listFiles: async () => files, listCommits: async () => commits,
      isMaintainer: async () => true, signedMaintainerHead: async () => true,
      expectedBaseline: (p, texts) => expectedBaseline({getCommitParents}, {root:archive}, base, p, texts, read),
      listApprovals: async () => [], readFile: async (_, path) => contents.get(path),
      prsForMergeGroup: unexpected, postCheckRun: unexpected, close: unexpected, setLabels: unexpected,
    },
    api: {person: async () => ({ tier:"T1", open_prs:1 }), verifyLease: unexpected, approvers: unexpected, postEvent: unexpected},
    isQueueTip: unexpected, validateTree: async () => [], repoUrl: "https://github.com/autoethsearch/autoethsearch.org",
  };
  const evaluate = async (group = false) => (await evaluatePr(deps, group ? "merge_group" : "pull_request", pr.number, group ? head : undefined)).decision;
  return {pr, deps, files, contents, commits, responses, read, getCommitParents, archive, evaluate};
}

it("only the exact signed scheduler output gets the baseline exception on a PR or in the queue", async () => {
  for (const group of [false, true]) {
    const f = fixture();
    expect(await f.evaluate(group)).toMatchObject({ conclusion:"success", notes:expect.arrayContaining(["maintainer-baseline-advance"]) });
    expect(f.getCommitParents).toHaveBeenCalledWith(head);
    expect(f.archive).toHaveBeenCalledWith(base);
    expect(f.read.mock.calls.map(([url]) => url)).toEqual([api + "ref/heads/main", api + "commits/" + upstream, api + "trees/" + tree + "?recursive=1"]);
    for (const [, init] of f.read.mock.calls) {
      expect(init).toMatchObject({method:"GET",redirect:"error", signal:expect.any(AbortSignal)});
      expect(new Headers(init!.headers).has("authorization")).toBe(false);
    }
  }
});

const approvals = expect.arrayContaining(["approval-required", "platform-approval-required"]);
it("retains both approval gates without a verified trusted head, full diff, clean history and policy opt-in", async () => {
  const changes: ((f: ReturnType<typeof fixture>) => void)[] = [
    f => { f.deps.policy.paths.maintainer_development = false; },
    f => { f.pr.sameRepository = false; }, f => { f.pr.head_ref = branch + "a"; },
    f => { f.pr.head_ref = "m/upstream-aaaaaaaaaaaa"; },
    f => { f.deps.github.isMaintainer = async () => false; },
    f => { f.deps.github.signedMaintainerHead = async () => false; },
    f => { f.deps.api.person = async () => { throw Error("Unavailable"); }; },
    f => { f.commits.push(f.commits[0]!); }, f => { f.pr.changed_files = 66; },
    f => { f.files.pop(); }, f => { f.files[1] = f.files[0]!; },
    f => { f.files[0]!.previous = "decisions/DEC-1.md"; f.files[0]!.status = "renamed"; },
    f => { f.files[0]!.tree = "special"; }, f => { f.files[0]!.binary = true; },
    f => { f.getCommitParents.mockResolvedValue([base, head]); },
    f => { f.getCommitParents.mockResolvedValue([tree]); },
    ...["decisions/DEC-1.md","findings/FND-000001/finding.md","findings/FND-000001/decisions/x.md",
      "api/src/server.ts","governance/maintainers.yaml","reviews/REV-000001.md"].map(path =>
      (f: ReturnType<typeof fixture>) => { f.files[0]!.path = path; }),
  ];
  for (const change of changes) {
    const f = fixture();
    change(f);
    expect((await f.evaluate()).reasons).toEqual(approvals);
    expect(f.read).not.toHaveBeenCalled();
  }
});

it("checks all generated files including the README, CURRENT, task bodies, pins, graph and revision map", async () => {
  for (const pattern of [/^README/, /CURRENT$/, /^tasks\//, /^graph\//, /-proofs.md$/, /spec-versions.json$/, /^baseline\/.+\/README/]) {
    const f = fixture();
    const path = f.files.find(file => pattern.test(file.path))!.path;
    f.contents.set(path, f.contents.get(path) + "\nUnrelated changes\n");
    expect((await f.evaluate()).reasons, path).toEqual(approvals);
  }
  const f = fixture();
  f.files.find(file => file.path.startsWith("tasks/"))!.path = "tasks/TASK-000001.md";
  expect((await f.evaluate()).reasons).toEqual(approvals);
});

it("keeps the normal approval path on upstream drift, incomplete metadata, or unavailability", async () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => { f.responses[0] = {...ref, object:{type:"commit", sha:head}}; },
    (f: ReturnType<typeof fixture>) => { f.responses[1] = {...commit, sha:head}; },
    (f: ReturnType<typeof fixture>) => { f.responses[2] = {...listing, truncated:true}; },
    (f: ReturnType<typeof fixture>) => { f.read.mockRejectedValue(Error("timed out")); },
  ]) {
    const f = fixture();
    change(f);
    expect((await f.evaluate()).reasons).toEqual(approvals);
  }
  const f = fixture();
  f.read.mockRejectedValue(Error("timed out"));
  f.deps.github.listApprovals = async () => [{user_id:2}];
  f.deps.api.approvers = async () => [{user_id:2,tier:"T1",involved:false}];
  expect((await f.evaluate()).conclusion).toBe("success");
  expect(f.read).not.toHaveBeenCalled();
});

it("the baseline exception still requires clean validation and commit trailers", async () => {
  const f = fixture();
  f.commits[0]!.message = "missing trailers";
  f.deps.validateTree = async () => [{rule:"bad.schema",path:"baseline/CURRENT",level:"error",message:"bad baseline"}];
  expect(await f.evaluate()).toMatchObject({conclusion:"failure",reasons:expect.arrayContaining(["schema","trailers"])});
});

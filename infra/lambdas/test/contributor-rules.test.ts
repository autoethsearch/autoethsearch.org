import { expect, it } from "vitest";
import { loadPolicy } from "../../../checker/src/policy.ts";
import { evaluateGate, type Approval, type GateInput } from "../hygiene/gate.ts";

const policy = loadPolicy(new URL("../../..", import.meta.url).pathname);
const head = "b".repeat(40);
const pr = { number: 5, head_sha: head, branch: "alice-patch-1", title: "Clarify the introduction",
  body: "Explain the project in plain language.", author_id: 42, author_login: "alice" };
const signOff = "\n\nSigned-off-by: Alice <42+alice@users.noreply.github.com>\n";
const first = { sha: "a".repeat(40), message: "Clarify the introduction" };
const last = { sha: head, message: "Fix a typo" };
const approval: Approval = { user_id: 57, maintainer: true, tier: "T3", involved: false };
const readme = { path: "README.md", status: "modified" as const, bytes: 42 };

function check(overrides: Partial<GateInput>) {
  return evaluateGate({
    event: "pull_request", pr, sameRepository: false, authorFork: true, commits: [first, last],
    author: { tier: "T0", open_prs: 1, maintainer: false }, lease: { status: "none" },
    files: [readme], filesIncomplete: false, contents: {}, treeIssues: [], approvals: [approval],
    ...overrides,
  }, policy);
}

it("allows a plain description and trailer-free commits from a first-time contributor through the queue", () => {
  const files = [readme, { path: "site/src/pages/index.astro" }, { path: "docs/guide/start.md" }];
  for (const event of ["pull_request", "merge_group"] as const) {
    expect(check({ event, files })).toMatchObject({ conclusion: "success", close: null, intake: null });
    expect(check({ event, commits: [last] }).conclusion).toBe("success");
    // A branch that happens to look like a finding must never create a record.
    expect(check({
      event, pr: { ...pr, branch: "t/TASK-000001/7/FND-000010" },
      lease: { status: "active", lease: "LSE-000007", owns_finding_id: true, task_kind: "area-review" },
    })).toMatchObject({ conclusion: "success", intake: null });
    for (const approvals of [[], [{ ...approval, maintainer: false }], [{ ...approval, user_id: pr.author_id }]]) {
      expect(check({ event, approvals })).toMatchObject({ reasons: ["platform-approval-required"], close: null });
    }
  }
});

it("accepts a GitHub editor credit update without trailers once a maintainer approves it", () => {
  const update = {
    pr: { ...pr, number: 108, title: "Revise credits", body: "Updated credits section to acknowledge sources." },
    files: [readme], sameRepository: true, authorFork: false,
    commits: [{ sha: head, message: "Revise credits" }],
  };
  for (const event of ["pull_request", "merge_group"] as const) {
    const pending = check({ ...update, event, approvals: [] });
    expect(pending.reasons).toEqual(["platform-approval-required"]);
    expect(pending.notes.join(" ")).not.toContain("Signed-off-by");
    expect(check({ ...update, event }).conclusion).toBe("success");
  }
});

it("allows a title alone for site and docs changes but still requires independent approval", () => {
  for (const event of ["pull_request", "merge_group"] as const) {
    for (const path of ["README.md", "docs/guide.md", "site/src/pages/index.astro"]) {
      const update = { event, pr: { ...pr, body: "" }, files: [{ path }] };
      expect(check({ ...update, approvals: [] })).toMatchObject({
        conclusion: "failure", reasons: ["platform-approval-required"], close: null,
      });
      expect(check(update)).toMatchObject({ conclusion: "success", intake: null });
    }
  }
});

it("still requires a nonempty commit list", () => {
  expect(check({ commits: [] }).issues.map(i => i.rule)).toContain("pr.commit-count");
});

it("limits the approval exception to verified same-repository maintainers", () => {
  const author = { tier: "T1" as const, maintainer: true, open_prs: 1 };
  const maintainer = { author, sameRepository: true, authorFork: false, verifiedDevelopmentHead: true, approvals: [] };
  expect(check(maintainer)).toMatchObject({ conclusion: "success", notes: ["maintainer-development"] });
  for (const change of [{ verifiedDevelopmentHead: false }, { sameRepository: false, authorFork: true },
    { author: { ...author, maintainer: false } }]) {
    expect(check({ ...maintainer, ...change }).reasons).toContain("platform-approval-required");
  }
});

it("requires the whole diff, including rename sources, to qualify", () => {
  expect(check({ filesIncomplete: true }).reasons).toContain("paths");
  expect(check({ files: [{ ...readme, status: "renamed" }] }).conclusion).toBe("failure");
  expect(check({ files: [{ ...readme, status: "renamed", previous: "docs/overview.md" }] }).conclusion).toBe("success");
  for (const path of ["policy/paths.yaml", "package.json", "autoresearch/server.mjs"]) {
    const files = [readme, { path }];
    expect(check({ files }).conclusion).toBe("success");
    expect(check({ files, approvals: [] }).reasons).toEqual(["platform-approval-required"]);
  }
  for (const path of ["baseline/R2/README.md", "reviews/REV-000001.md", "site-tools/index.ts"]) {
    for (const files of [[readme, { path }], [{ ...readme, status: "renamed" as const, previous: path }]]) {
      expect(check({ files }).reasons).toEqual(expect.arrayContaining(["naming", "trailers"]));
    }
  }
});

it("still requires a lease, the record form and one commit with agent and task trailers for research", () => {
  const result = check({
    pr: { ...pr, branch: "t/TASK-000001/7/FND-000010", title: "FND-000010 sec: a short claim" },
    commits: [first, last].map(c => ({ ...c, message: c.message + signOff })),
    author: { tier: "T1", maintainer: false, open_prs: 1 }, files: [{ path: "findings/FND-000010/finding.md" }],
  });
  expect(result.close).toBe("no-lease");
  expect(result.issues.map(i => i.rule)).toEqual(expect.arrayContaining([
    "pr.org-only-tick", "pr.commit-count", "pr.trailer-agent", "pr.trailer-task",
  ]));
});

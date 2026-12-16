import { changesRelease, PROTOCOL_OWNER } from "../../../checker/src/protocol-review.ts";
// `hygiene` handler (03 §2.3 D, 01 §5.9): turns a normalized webhook event into one `sphincs-gate` check run,
// label changes, a close with a reason code, and (for finding PRs passing submission-gate) an intake event to the
// Task API. GitHub and Task API access are injected ports so this stays testable without network or AWS SDKs.
// The handler holds no LLM key and never posts PR comments (REQ-762): output is the check run + labels only.
import { parseFrontMatter } from "../../../checker/src/frontmatter.ts";
import type { Issue } from "../../../checker/src/issues.ts";
import type { Policy } from "../../../checker/src/policy.ts";
import { isSimplePlatformChange, parseBranch, type CommitInput, type PrFile, type PrForm } from "../../../checker/src/pr.ts";
import type { TaskKind, Tier } from "../../../checker/src/model.ts";
import { BudgetExhaustedError } from "../lib/github.ts";
import type { NormalizedEvent } from "../webhook-ingest/core.ts";
import { recordBasePaths } from "./record-ownership.ts";
import { candidateShape } from "./baseline.ts";
import { OPEN_PR_LIMIT_LABEL, evaluateGate, waitsOnOthers, type Approval, type GateDecision, type LeaseVerification } from "./gate.ts";

export const CHECK_NAME = "sphincs-gate";

export interface PrDetails {
  number: number;
  head_sha: string;
  base_sha?: string;
  developmentBase?: { ref: string; sha: string };
  head_ref: string;
  sameRepository?: boolean;
  authorFork?: boolean;
  title: string;
  body: string | null;
  author_id: number;
  author_login: string;
  /** `open` / `closed` from GitHub; review events carry no PR state, so they check this. */
  state?: string;
  /** GitHub's count of changed files; the file listing stops at 3000. Unknown counts as incomplete. */
  changed_files?: number;
  commits?: number;
}

export interface GithubPort {
  getPr(number: number): Promise<PrDetails>;
  listCommits(number: number): Promise<CommitInput[]>;
  listFiles(number: number): Promise<PrFile[]>;
  /** File text at a commit; undefined when missing or not text. */
  readFile(sha: string, path: string): Promise<string | undefined>;
  queuedRevision?(number: number, group: string, files: PrFile[]): Promise<{ parent: string; changed: boolean }>;
  validRelease?(pr: PrDetails, group?: string): Promise<boolean>;
  protocolApproved?(pr: PrDetails): Promise<boolean>;
  listApprovals(number: number): Promise<{ user_id: number }[]>;
  /** PRs for a head SHA in a merge_group batch. */
  prsForMergeGroup(headSha: string): Promise<number[]>;
  signedMaintainerHead?(pr: PrDetails, commits: string[]): Promise<boolean>;
  expectedBaseline?(pr: PrDetails, contents: Record<string, string>): Promise<Map<string, string> | undefined>;
  isMaintainer(userId: number): Promise<boolean>;
  postCheckRun(run: { name: string; head_sha: string; external_id: string; details_url?: string; conclusion: "success" | "failure"; output: { title: string; summary: string } }): Promise<void>;
  setLabels(number: number, change: { add: string[]; remove: string[] }): Promise<void>;
  close(number: number, reason: string): Promise<void>;
  /**
   * Open PRs of one author that carry `label`, oldest first. Optional: without it, a PR that waits on the open-PR
   * limit is only evaluated again by its own events (push, edit, review).
   */
  listOpenPrsByAuthor?(authorLogin: string, label: string): Promise<number[]>;
}

export interface LeaseVerifyResponse {
  valid: boolean;
  reason: string;
  in_grace?: boolean;
  holder_tier?: string;
  review_subject?: string;
  task?: string;
  kind?: string;
  reserved_ids?: string[];
  /** IDs reserved by the lease's holder under any lease or none (issue 1166); absent from an older API. */
  holder_reserved_ids?: string[];
}

/** The IDs a PR may use for new records: its lease's and its author's reservations (undefined: the API did not say). */
function reservedFor(r: LeaseVerifyResponse): string[] | undefined {
  return r.holder_reserved_ids === undefined ? undefined : [...(r.reserved_ids ?? []), ...r.holder_reserved_ids];
}

export interface TaskApiPort {
  /** GET /internal/leases/verify (HMAC). Throws when the API is unreachable. */
  verifyLease(q: { lease: string; holder: number; finding?: string }): Promise<LeaseVerifyResponse>;
  /** POST /internal/events (HMAC). */
  postEvent(ev: Record<string, unknown>): Promise<void>;
  /** Contributor tier and open PR count, from the API's people/prs tables. Throws when unreachable. */
  /** `open_prs_limit`: the per-person limit when a throughput profile raises it (ADR 0020); else the tier default. */
  person(id: number): Promise<{ tier: Tier; open_prs: number; open_prs_limit?: number }>;
  /** Tier and involvement of each approver with this PR's subject (REQ-813). */
  approvers(pr: number, ids: number[], subject?: { author: number; commits: CommitInput[] }): Promise<{ user_id: number; tier: Tier; involved: boolean }[]>;
}

export interface HygieneDeps {
  orchestratorBotUserId?: string;
  policy: Policy;
  /** Required checks are SHA-scoped. PR events must not publish on a live merge group. */
  isQueueTip: (sha: string) => Promise<boolean>;
  /** Retry outstanding queue failures even if this evaluation restores eligibility. */
  reconcileQueueEligibility?: (pr: PrDetails, revoke: boolean) => Promise<void>;
  github: GithubPort;
  api: TaskApiPort;
  /**
   * `validate` on the merged tree, restricted to changed paths (plus tree-wide follow-up rules). The merged tree is
   * `mergeGroupSha` for a merge group, else the PR's current test merge; it throws while GitHub has none yet.
   */
  validateTree(pr: PrDetails, paths: string[], mergeGroupSha?: string): Promise<Issue[]>;
  repoUrl: string; // https://github.com/<CONTENT_REPO>, from configuration (ADR 0001)
  /** Clock for the re-evaluation deadline (tests); defaults to Date.now. */
  nowMs?: () => number;
}

/**
 * Parse the PR form: the fenced `key: value` blocks of the PR template (.github/PULL_REQUEST_TEMPLATE/research.md), and the
 * `- key: value` list items of the task-kind templates (protocol/templates/<kind>.md, protocol 6.5), which is how
 * an agent following its template writes the form (issue 754). A list item counts only when its value is one token.
 * Last, a bare `key: value` line outside the fenced blocks, starting at the line's first column (a form written as
 * plain lines, or a record's YAML front matter pasted into the body, issue 1181); the value may be quoted.
 * The fenced block wins over list items, and list items over bare lines. `none` and empty values are treated as
 * absent; unknown keys are ignored.
 */
export function parsePrForm(raw: string): PrForm {
  const body = raw.replace(/\r\n?/g, "\n"); // bodies edited on github.com carry CRLF line ends
  const keys = new Set<keyof PrForm>(["task", "lease", "finding", "review", "subject"]);
  const fenced: PrForm = {};
  const listed: PrForm = {};
  const bare: PrForm = {};
  const take = (into: PrForm, m: RegExpExecArray | null) => {
    if (!m) return;
    const k = m[1] as keyof PrForm;
    const v = m[2] ?? "";
    if (keys.has(k) && v !== "" && v !== "none") into[k] = v;
  };
  for (const block of body.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) {
    for (const ln of (block[1] ?? "").split("\n")) take(fenced, /^\s*([a-z_]+)\s*:\s*(\S*)\s*$/.exec(ln));
  }
  for (const ln of body.replace(/```[^\n]*\n[\s\S]*?```/g, "").split("\n")) {
    take(listed, /^[ \t]*[-*][ \t]+([a-z_]+)[ \t]*:[ \t]*`?([^\s`]+)`?[ \t]*$/.exec(ln));
    take(bare, /^([a-z_]+)[ \t]*:[ \t]*["'`]?([^\s"'`]+)["'`]?[ \t]*$/.exec(ln));
  }
  return { ...bare, ...listed, ...fenced };
}

/** A lease as the PR form writes it (`266`, `LSE-266` or `LSE-000266`), in the Task API's ID form. */
export function formLeaseId(value: string | undefined): string | undefined {
  const m = /^(?:LSE-)?(\d+)$/.exec(value ?? "");
  return m ? `LSE-${(m[1] ?? "").padStart(6, "0")}` : undefined;
}

async function verify(deps: HygieneDeps, pr: PrDetails, contents: Record<string, string>): Promise<LeaseVerification> {
  const b = parseBranch(pr.head_ref);
  if (b?.kind === "review" && b.review) return verifyReview(deps, pr, b.review, contents);
  if (!b?.lease) return { status: "none" };
  let r: LeaseVerifyResponse;
  try {
    r = await deps.api.verifyLease({ lease: b.lease, holder: pr.author_id, finding: b.finding });
  } catch {
    return { status: "unreachable" };
  }
  const kind = r.kind as TaskKind | undefined;
  if (r.valid && r.task && r.task !== b.task) return { status: "none", lease: b.lease, task_kind: kind };
  if (r.reason === "finding-id-not-reserved") return { status: "active", lease: b.lease, owns_finding_id: false, task_kind: kind, review_subject: r.review_subject, reserved_ids: reservedFor(r) };
  if (!r.valid) return { status: "none", lease: b.lease, task_kind: kind };
  return { status: r.in_grace ? "grace" : "active", lease: b.lease, owns_finding_id: b.finding ? true : undefined, task_kind: kind, review_subject: r.review_subject, reserved_ids: reservedFor(r) };
}

/** The `lease:` front-matter field of the PR's own review record (`…/<REV-id>.md`), if the PR changes one. */
function recordLease(review: string, contents: Record<string, string>): string | undefined {
  for (const [path, text] of Object.entries(contents)) {
    if (!path.endsWith(`/${review}.md`)) continue;
    try {
      const lease = parseFrontMatter(text).data.lease;
      if (typeof lease === "string" || typeof lease === "number") return formLeaseId(String(lease));
    } catch {
      // Malformed front matter is reported by the tree rules; it just names no lease here.
    }
  }
  return undefined;
}

/**
 * Review PRs (`r/<REV-id>`, protocol 6.4) carry no lease in the branch: the lease is the PR form's `lease:` field,
 * or else the `lease:` field of the review record the PR adds. It counts only when the Task API confirms that it is
 * the author's and that it reserved the branch's REV ID; the lease's kind then selects the path rule. A lease that
 * fails that is `none` (the gate closes with `no-lease`); no lease named anywhere is `unnamed` (the gate fails with
 * `no-lease` and the PR stays open for the author to add it, issue 1181). A fulfilled lease still counts (the API
 * reports it valid), so a corrected PR for the same REV ID passes after an earlier one was closed.
 */
async function verifyReview(deps: HygieneDeps, pr: PrDetails, review: string, contents: Record<string, string>): Promise<LeaseVerification> {
  const lease = formLeaseId(parsePrForm(pr.body ?? "").lease) ?? recordLease(review, contents);
  if (!lease) return { status: "unnamed" };
  let r: LeaseVerifyResponse;
  try {
    r = await deps.api.verifyLease({ lease, holder: pr.author_id });
  } catch {
    return { status: "unreachable" };
  }
  const kind = r.kind as TaskKind | undefined;
  if (!r.valid || !(r.reserved_ids ?? []).includes(review)) return { status: "none", lease, task_kind: kind };
  return { status: r.in_grace ? "grace" : "active", lease, task_kind: kind, review_subject: r.review_subject, reserved_ids: reservedFor(r) };
}

const TEXT = /\.(?:md|ya?ml|json|txt|lean|v|toml|csv)$/;

/**
 * Evaluate the current PR head without writing checks, labels or intake events. Path rules use the PR's own diff;
 * tree rules use the merge result (`mergeGroupSha`: the merge group commit the PR is being evaluated in).
 */
export async function evaluatePr(deps: HygieneDeps, event: "pull_request" | "merge_group", number: number, mergeGroupSha?: string): Promise<{ pr: PrDetails; decision: GateDecision; verifiedLease?: string }> {
  const gh = deps.github;
  const pr = await gh.getPr(number);
  const [commits, files, rawApprovals] = await Promise.all([gh.listCommits(number), gh.listFiles(number), gh.listApprovals(number)]);
  const maintainer = await gh.isMaintainer(pr.author_id);
  let author: { tier: Tier; open_prs: number; open_prs_limit?: number };
  let authorUnverified = false;
  try {
    author = await deps.api.person(pr.author_id);
  } catch (e) {
    if (e instanceof Error && e.name === "PersonNotFoundError") {
      // Account absent from the API snapshot has not passed T1 sign-in: fail closed as T0.
      author = { tier: "T0", open_prs: 0 };
    } else {
      // API or GitHub search unreachable: fail closed as unverified (mark, never silently grant open_prs=0).
      author = { tier: "T1", open_prs: 0 };
      authorUnverified = true;
    }
  }
  const ids = rawApprovals.map((a) => a.user_id);
  let approvals: Approval[] = [];
  if (ids.length > 0) {
    // Fails closed: when the API cannot answer, no approval counts.
    const info = await deps.api.approvers(number, ids, { author: pr.author_id, commits }).catch(() => []);
    approvals = await Promise.all(info.map(async (a) => ({ ...a, maintainer: await gh.isMaintainer(a.user_id) })));
  }
  const changed = files.filter((f) => f.status !== "removed");
  const contents: Record<string, string> = {};
  for (const f of changed) {
    if (!TEXT.test(f.path) && f.path !== "baseline/CURRENT") continue;
    const t = await gh.readFile(pr.head_sha, f.path);
    if (t !== undefined) contents[f.path] = t;
  }
  // After the contents: a review PR may name its lease only in the review record it adds.
  const filesIncomplete = files.length !== pr.changed_files;
  const simplePlatform = !filesIncomplete && isSimplePlatformChange(files, deps.policy);
  const lease: LeaseVerification = simplePlatform ? { status: "none" } : await verify(deps, pr, contents);
  const treeIssues = await deps.validateTree(pr, changed.map((f) => f.path), mergeGroupSha);
  const queued = mergeGroupSha && gh.queuedRevision ? await gh.queuedRevision(number, mergeGroupSha, files) : undefined;
  if (queued?.changed) {
    treeIssues.push({ path: "merge", rule: "queue.head-changed", level: "error", message: "Requeue the latest PR revision" });
  }
  // Use GitHub's main revision or the immediate parent of this queued
  // squash, never the editable PR head or the merged result itself.
  const baseContents = new Map<string, string>();
  const branch = simplePlatform ? undefined : parseBranch(pr.head_ref);
  const base = queued?.parent ?? pr.base_sha;
  if (base && branch && branch.kind !== "maintainer" && branch.kind !== "orchestrator") {
    for (const path of recordBasePaths(branch, files)) {
      const text = await gh.readFile(base, path);
      if (text !== undefined) baseContents.set(path, text);
    }
  }
  const active = "protocol/protocol.txt";
  if (files.some(f => f.path === active || f.previous === active) && !await gh.validRelease?.(pr, mergeGroupSha)) {
    treeIssues.push({ path: active, rule: "protocol.release-record", level: "error", message: "Prepare this PR with scripts/protocol.mjs" });
  }
  const body = pr.body ?? "";
  const shas = commits.map(c => c.sha ?? "");
  const complete = shas.length === pr.commits && shas.at(-1) === pr.head_sha
    && shas.every(Boolean) && new Set(shas).size === shas.length;
  if (simplePlatform && !complete) {
    treeIssues.push({ path: "commits", rule: "pr.commit-count", level: "error", message: "Incomplete commit list" });
  }
  // Verify the live PR again for the queue. Do not rely on a passing PR check or a PR-supplied identity.
  const verifiedDevelopmentHead = deps.policy.paths.maintainer_development === true && maintainer
    && !authorUnverified && pr.sameRepository === true && !filesIncomplete
    && (simplePlatform ? complete : parseBranch(pr.head_ref)?.kind === "maintainer" && shas.length === 1 && shas[0] === pr.head_sha)
    && (await gh.signedMaintainerHead?.(pr, shas)) === true;
  const expectedBaseline = verifiedDevelopmentHead && pr.developmentBase?.ref === "main" && candidateShape(pr.head_ref, files)
    && !approvals.some(a => a.maintainer && !a.involved && a.user_id !== pr.author_id)
    ? await gh.expectedBaseline?.(pr, contents) : undefined;
  const decision = evaluateGate({
    verifiedDevelopmentHead, expectedBaseline,
    protocolApproved: changesRelease(files) && await gh.protocolApproved?.(pr) === true,
    event,
    pr: { number, head_sha: pr.head_sha, branch: pr.head_ref, title: pr.title, body, author_id: pr.author_id, author_login: pr.author_login },
    commits, files, filesIncomplete,
    contents, baseContents, form: parsePrForm(body), author: { ...author, maintainer, unverified: authorUnverified }, lease, approvals, treeIssues,
    sameRepository: pr.sameRepository, authorFork: pr.authorFork,
    orchestratorBotUserId: deps.orchestratorBotUserId,
  }, deps.policy);
  return { pr, decision, verifiedLease: lease.status === "active" || lease.status === "grace" ? lease.lease : undefined };
}

const SIGNOFF_GUIDE = "https://github.com/autoethsearch/autoethsearch.org/blob/main/CONTRIBUTING.md#fix-a-missing-sign-off";

// Keep the structured report intact for automated readers. Use only fixed text
// and a trusted URL for the guidance GitHub displays above it (REQ-577).
export function withSignoffHelp(output: { title: string; summary: string }, decisions: GateDecision[]) {
  const missingBlock = decisions.some(d => d.issues.some(i => i.rule === "pr.trailers"));
  if (!missingBlock && !decisions.some(d => d.issues.some(i => i.rule === "pr.trailer-dco"))) return { output };
  const title = missingBlock ? "Fix the commit message" : "Fix the DCO sign-off";
  const fix = missingBlock
    ? "End the commit message with `Agent`, `Task` and `Signed-off-by` on consecutive lines after a blank line."
    : "Add or correct `Signed-off-by: Your Name <email>` in the final block of the commit message.";
  const help = fix + " Editing the PR description won’t fix this.\n\n"
    + `[How to fix the sign-off](${SIGNOFF_GUIDE}) · For research, ask your agent to amend the existing commit.\n\n`;
  return { details_url: SIGNOFF_GUIDE, output: { title: `${CHECK_NAME}: ${title}`, summary: help + output.summary } };
}

/** Check-run text is built only from structured fields (REQ-577): reason codes, rule IDs and paths. */
export function checkOutput(d: GateDecision): { title: string; summary: string } {
  const lines = [`status: ${d.summary.status}`, `reasons: ${d.summary.reasons.join(", ")}`, `errors: ${d.summary.error_count}`, `flags: ${d.summary.flag_count}`];
  for (const n of d.notes) lines.push(`note: ${n}`);
  for (const i of d.issues.slice(0, 50)) lines.push(`- ${i.rule} ${JSON.stringify(i.path)}`);
  if (d.issues.length > 50) lines.push(`- (+${d.issues.length - 50} more)`);
  return { title: `${CHECK_NAME}: ${d.conclusion}`, summary: "```\n" + lines.join("\n") + "\n```" };
}

/**
 * `failing` when the author has something to fix. A gate that passes, or fails only while it waits on approvals
 * (`approval-required`, `platform-approval-required`), is `passing`: a new commit cannot supply an independent
 * approval, so the PR must not land on the author's attention list (protocol 5.2, issue 1131).
 */
export function authorChecks(d: GateDecision): "passing" | "failing" {
  return d.conclusion === "success" || waitsOnOthers(d.reasons) ? "passing" : "failing";
}

async function intakeEvent(deps: HygieneDeps, pr: PrDetails, d: GateDecision, verifiedLease?: string): Promise<Record<string, unknown>> {
  const ev: Record<string, unknown> = {
    type: "pr.opened", pr: pr.number, author: pr.author_id, author_login: pr.author_login,
    lease: d.siteOrDocs ? null : verifiedLease ?? null, checks: authorChecks(d),
    pr_url: `${deps.repoUrl}/pull/${pr.number}`,
  };
  if (d.intake) {
    const text = await deps.github.readFile(pr.head_sha, `findings/${d.intake.finding_id}/finding.md`);
    if (text !== undefined) {
      try {
        const { data, body } = parseFrontMatter(text);
        ev.submission_gate = "passed";
        ev.finding = {
          id: d.intake.finding_id, title: String(data.title ?? ""), claim: String(data.claim ?? ""), body,
          finding_type: String(data.finding_type ?? ""), claimed_severity: String(data.claimed_severity ?? ""),
        };
      } catch {
        ev.submission_gate = "failed";
      }
    }
  }
  return ev;
}

export interface HygieneResult {
  evaluated: number[];
  closed: number[];
  intake: string[];
  /** `queue-tip` skips only check publication; PR moderation still runs. */
  skipped?: "base-missing" | "queue-tip" | "inactive-group" | "check-event";
  merge_group?: "pending" | "success" | "failure";
  reason?: string;
}

/** Review actions that change which approvals count, so the gate (e.g. `platform-approval-required`) is re-run. */
export const REVIEW_REEVALUATE = /^pull_request_review\.(?:submitted|dismissed)$/;

/** PR changes that need a fresh gate; closing a PR separately rechecks waiting submissions. */
export const PR_REEVALUATE = /^pull_request\.(?:opened|reopened|synchronize|edited|ready_for_review|labeled|unlabeled)$/;

/** At most this many waiting PRs are evaluated again per closed PR, and none is started after the deadline. */
export const RECHECK_MAX = 5;
export const RECHECK_DEADLINE_MS = 25_000;

/**
 * A PR of `authorLogin` was merged or closed, so the author may be back under the open-PR limit: evaluate the
 * author's PRs that wait on it (label `hygiene:open-pr-limit`) again, oldest first. Like a review event this only
 * re-posts `sphincs-gate` and the labels; it never closes a PR and records no intake. Each PR counts the author's
 * open PRs afresh, so the ones still over the limit keep waiting. One failed evaluation does not stop the others.
 */
async function recheckWaiting(deps: HygieneDeps, authorLogin: string, res: HygieneResult): Promise<HygieneResult> {
  if (!deps.github.listOpenPrsByAuthor || !authorLogin) return res;
  const now = deps.nowMs ?? Date.now;
  const start = now();
  const waiting = (await deps.github.listOpenPrsByAuthor(authorLogin, OPEN_PR_LIMIT_LABEL)).slice(0, RECHECK_MAX);
  let failure: { error: unknown } | undefined;
  for (const n of waiting) {
    if (now() - start > RECHECK_DEADLINE_MS) break;
    try {
      res.evaluated.push(...(await handlePrGate(deps, n, RECHECK_KIND)).evaluated);
    } catch (error) {
      // Out of GitHub calls for this invocation: the rest wait for the next closed PR (or their own next event).
      if (error instanceof BudgetExhaustedError) break;
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
  return res;
}

/** `handlePrGate` kind for a re-evaluation that must not close the PR or record intake. */
const RECHECK_KIND = "recheck.open-pr-limit";

/**
 * Entry point for `pull_request.*`, `pull_request_review.submitted|dismissed` and `merge_group.checks_requested`
 * events routed to `hygiene`.
 */
export async function handleHygiene(event: NormalizedEvent, deps: HygieneDeps): Promise<HygieneResult> {
  const res: HygieneResult = { evaluated: [], closed: [], intake: [] };
  if (event.review && REVIEW_REEVALUATE.test(event.kind)) {
    // A maintainer approval (or a dismissal) changes the approvals the gate counts: re-post `sphincs-gate` and the
    // labels for the PR's current head. No close and no intake here; those stay on pull_request events.
    const n = event.review.pr;
    if (!Number.isInteger(n) || n <= 0) return res;
    // The owner can submit a head-bound release decision on their own PR.
    if (event.kind === "pull_request_review.submitted" && event.review.state.toLowerCase() === "commented" && event.review.user_id !== PROTOCOL_OWNER) return res;
    const current = await deps.github.getPr(n);
    if (current.state !== undefined && current.state !== "open") return res;
    return handlePrGate(deps, n, event.kind);
  }
  if (event.merge_group) {
    if (event.kind !== "merge_group.checks_requested") return res;
    // One check run on the synthetic merge-group SHA: success only when every PR in the batch passes.
    const nums = await deps.github.prsForMergeGroup(event.merge_group.head_sha);
    const groupSha = event.merge_group.head_sha;
    const decisions = await Promise.all(nums.map((n) => evaluatePr(deps, "merge_group", n, groupSha)));
    const failing = decisions.filter((x) => x.decision.conclusion === "failure");
    const summary = [
      `prs: ${nums.join(", ") || "unresolved"}`,
      `failing: ${nums.length ? failing.map((x) => x.pr.number).join(", ") || "none" : "unresolved"}`,
      ...failing.map(({ pr, decision }) => `pr ${pr.number}: ${decision.reasons.join(", ")}`),
    ];
    res.evaluated = nums;
    await deps.github.postCheckRun({
      name: CHECK_NAME, head_sha: event.merge_group.head_sha, external_id: "merge-group",
      conclusion: nums.length > 0 && failing.length === 0 ? "success" : "failure",
      ...withSignoffHelp(
        { title: `${CHECK_NAME}: merge group`, summary: "```\n" + summary.join("\n") + "\n```" },
        failing.map(x => x.decision),
      ),
    });
    return res;
  }
  if (event.pr && event.kind === "pull_request.closed") return recheckWaiting(deps, event.pr.author_login, res);
  if (!event.pr || !PR_REEVALUATE.test(event.kind)) return res;
  if (event.pr.state !== "open") return res;
  return handlePrGate(deps, event.pr.number, event.kind);
}

async function handlePrGate(deps: HygieneDeps, number: number, kind: string): Promise<HygieneResult> {
  const { pr, decision, verifiedLease } = await evaluatePr(deps, "pull_request", number);
  const res: HygieneResult = { evaluated: [pr.number], closed: [], intake: [] };
  // Only the check is SHA-scoped. Defer a failed lookup until PR-number moderation completes.
  let invalidationFailure: { error: unknown } | undefined;
  // The open-PR limit is admission-only. All other holds, including an unreachable lease
  // service, are binding on a queued entry. Never issue a queue success from a PR event.
  const revoke = decision.reasons.some(reason => reason !== "ok" && reason !== "limit-open-prs");
  try {
    await deps.reconcileQueueEligibility?.(pr, revoke);
  } catch (error) {
    invalidationFailure = { error };
  }
  let guardFailure: { error: unknown } | undefined;
  try {
    if (await deps.isQueueTip(pr.head_sha)) res.skipped = "queue-tip";
  } catch (error) {
    guardFailure = { error };
  }
  if (!guardFailure && !res.skipped && (!invalidationFailure || decision.conclusion === "failure")) {
    await deps.github.postCheckRun({
      name: CHECK_NAME, head_sha: pr.head_sha, external_id: `pr:${pr.number}`, conclusion: decision.conclusion,
      ...withSignoffHelp(checkOutput(decision), [decision]),
    });
  }
  if (decision.labels.add.length || decision.labels.remove.length) await deps.github.setLabels(pr.number, decision.labels);
  if (decision.close && !REVIEW_REEVALUATE.test(kind) && kind !== RECHECK_KIND) {
    await deps.github.close(pr.number, decision.close);
    res.closed.push(pr.number);
  }
  // Record the PR with the Task API (REQ-1211 intake only once submission-gate passed; never for closed PRs).
  const live = !decision.close && (pr.state === undefined || pr.state === "open");
  if (live && /^pull_request\.(?:opened|reopened|synchronize|edited)$/.test(kind)) {
    const ev = await intakeEvent(deps, pr, decision, verifiedLease);
    if (kind === "pull_request.reopened") ev.reopened = true;
    if (kind === "pull_request.synchronize") ev.type = "pr.synchronized";
    try {
      await deps.api.postEvent(ev);
      if (ev.submission_gate === "passed") res.intake.push(decision.intake!.finding_id);
    } catch {
      // The reconciler sweeper retries from GitHub state (REQ-741); never fail the check for this.
    }
  } else if (live && kind !== RECHECK_KIND && decision.conclusion === "success" && !guardFailure && !res.skipped && !invalidationFailure) {
    // Successful approval and label changes clear stale attention without re-importing the PR.
    await deps.api.postEvent({ type: "pr.checks", pr: pr.number, conclusion: "success" }).catch(() => {});
  }
  if (guardFailure) throw guardFailure.error;
  if (invalidationFailure) throw invalidationFailure.error;
  return res;
}

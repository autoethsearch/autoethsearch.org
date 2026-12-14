// Escalation close (01 §5.11 steps 3-4, ADR 1002 item 4): the API tells the outcome rule when a finding's escalation
// slots have closed, so a split vote leaves `escalated-review` once the escalation reviews are submitted and merged.
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { deriveFinding, escalationClosedFromSnapshot, loadRepo, type RecordFile, type RepoContent, type ReviewFrontMatter } from "@sphincs/checker";
import { bundle, findingData, reviewRec } from "../../checker/test/fixtures.ts";
import type { Ctx } from "../src/context.ts";
import { all, get, run } from "../src/db.ts";
import { buildSnapshot } from "../src/snapshot.ts";
import { closedEscalations, deriveCtx, escalationClosedLookup, importRepo } from "../src/tasks.ts";
import { REAL_ROOT, makeEnv } from "./helpers.ts";

const CONTENT = resolve(REAL_ROOT, "tests", "fixtures", "content");
const base = loadRepo(CONTENT);
const F = "FND-000900";
const FINDER = 8001;
const INITIAL = [8101, 8102]; // one supports, one refutes: a split vote at quorum 2 (low)
const ESC = [8201, 8202];
const finding = findingData(F, { authors: [FINDER], claimed_severity: "low", baseline: base.baselineCurrent });
const split = [reviewRec(F, INITIAL[0]!, "valid", "low"), reviewRec(F, INITIAL[1]!, "invalid", "low")];
const repoWith = (reviews: RecordFile<ReviewFrontMatter>[]): RepoContent => ({ ...base, findings: [...base.findings, bundle(finding, reviews)] });

const state = (ctx: Ctx, repo: RepoContent) => deriveFinding(repo.findings.find((b) => b.finding.data.id === F)!, deriveCtx(ctx)).state;
const escTask = (ctx: Ctx) => get<{ id: string; slots: number; base_state: string; min_tier: string }>(ctx.db, "SELECT id, slots, base_state, min_tier FROM tasks WHERE synthetic = 1 AND subject = ?", `${F}#escalation`);
let leaseSeq = 900;
/** A lease on the escalation task in the given state (the claim path is covered in leases.test.ts). */
function lease(ctx: Ctx, task: string, slot: number, holder: number, st: string): string {
  const id = `LSE-${String(++leaseSeq).padStart(6, "0")}`;
  const at = ctx.now().toISOString();
  run(ctx.db, `INSERT INTO leases (id, task, slot, holder, kind, agent, issued_at, last_heartbeat_at, expires_at, hard_deadline, state, ended_at, last_checkpoint_at)
    VALUES (?,?,?,?, 'finding-review', '{}', ?, ?, ?, ?, ?, ?, ?)`, id, task, slot, holder, at, at, at, at, st, st === "active" ? null : at, at);
  return id;
}
const escReview = (reviewer: number, leaseId: string, verdict: "valid" | "invalid", extra: Partial<ReviewFrontMatter> = {}) => reviewRec(F, reviewer, verdict, "low", { lease: leaseId, ...extra });

/** An environment where the finding has a split vote and its escalation task exists. */
function escalated() {
  const env = makeEnv({ root: CONTENT });
  const repo = repoWith(split);
  importRepo(env.ctx, "r1", "system:import", repo);
  const task = escTask(env.ctx)!;
  return { env, ctx: env.ctx, repo, task };
}

describe("escalation closes when the required reviews are submitted and on main", () => {
  it("publishes the initial and escalation task links separately without exposing other subjects", async () => {
    const { ctx, req } = makeEnv({ root: CONTENT });
    importRepo(ctx, "initial", "system:import", repoWith([]));
    const initial = buildSnapshot(ctx).tasks.find(t => t.finding_review?.finding === F)!;
    expect(initial.finding_review).toEqual({ finding: F, round: 1, escalation: false });
    importRepo(ctx, "split", "system:import", repoWith(split));
    const tasks = buildSnapshot(ctx).tasks;
    expect(tasks.find(t => t.id === escTask(ctx)!.id)?.finding_review).toEqual({ finding: F, round: 1, escalation: true });
    expect(tasks.find(t => t.id === "TASK-000001")).not.toHaveProperty("finding_review");
    for (const id of [initial.id, escTask(ctx)!.id]) {
      const live = await (await req("GET","/api/v1/tasks/" + id)).json();
      expect(live).toMatchObject({finding_review:tasks.find(t => t.id === id)!.finding_review,targets:[F]});
    }
    expect(await (await req("GET","/api/v1/tasks/TASK-000001")).json()).not.toHaveProperty("finding_review");
  });

  it("a split vote opens the escalation task and stays escalated-review while its slots are free", () => {
    const { ctx, repo, task } = escalated();
    expect(task).toMatchObject({ slots: 100, base_state: "open", min_tier: ctx.policy.quorum.escalation.slot_min_tier });
    expect(state(ctx, repo)).toBe("escalated-review");
    expect(escalationClosedLookup(ctx)(F, 1)).toBe(false);
    expect(closedEscalations(ctx)).toEqual([]);
    expect(buildSnapshot(ctx).escalations_closed).toEqual([]);
    expect(buildSnapshot(ctx).tasks.find(t=>t.id===task.id)?.escalation_progress).toEqual({required:2,merged:0});
    // No task for the round: not closed (and never for a finding without an escalation).
    expect(escalationClosedLookup(ctx)(F, 2)).toBe(false);
    expect(escalationClosedLookup(ctx)("FND-000001", 1)).toBe(false);
  });

  it("shows merged progress on one live task and suppresses stale evidence after redaction", async () => {
    const {ctx,env,task} = escalated();
    const id = lease(ctx,task.id,1,ESC[0]!,"fulfilled");
    lease(ctx,task.id,2,ESC[1]!,"fulfilled");
    importRepo(ctx,"r2","system:import",repoWith([...split,escReview(ESC[0]!,id,"valid")]));
    const detail = async () => (await env.req("GET","/api/v1/tasks/"+task.id)).json();
    const live = await detail();
    expect(live).toMatchObject({targets:[F],fulfilled:2,escalation_progress:{required:2,merged:1}});
    expect(live).toHaveProperty("escalation_progress",buildSnapshot(ctx).tasks.find(t=>t.id===task.id)?.escalation_progress);
    const list = await (await env.req("GET","/api/v1/tasks")).json() as {tasks:{id:string}[]};
    expect(list.tasks.find(t=>t.id===task.id)).not.toHaveProperty("escalation_progress");
    run(ctx.db,`INSERT INTO intake (id,pr,pr_url,title,claim,body,finding_type,claimed_severity,author,author_login,received_at,state)
      VALUES (?,1,'','','','','','low',1,'fixture',?,'redacted')`,F,ctx.now().toISOString());
    env.clock.advance(16000);
    const hidden = await detail();
    expect(hidden).toHaveProperty("review_withheld",true);
    expect(hidden).not.toHaveProperty("escalation_progress");
  });

  it("caps the requirement at task capacity and omits flagged and redacted progress", () => {
    const {ctx,task} = escalated();
    const progress = () => buildSnapshot(ctx).tasks.find(t=>t.id===task.id)?.escalation_progress;
    run(ctx.db,"UPDATE tasks SET slots=1 WHERE id=?",task.id);
    expect(progress()).toEqual({required:1,merged:0});
    run(ctx.db,"UPDATE tasks SET flagged=1 WHERE id=?",task.id);
    expect(progress()).toBeUndefined();
    run(ctx.db,"UPDATE tasks SET flagged=0 WHERE id=?",task.id);
    run(ctx.db,`INSERT INTO intake (id,pr,pr_url,title,claim,body,finding_type,claimed_severity,author,author_login,received_at,state)
      VALUES (?,1,'','','','','','low',1,'fixture',?,'redacted')`,F,ctx.now().toISOString());
    expect(progress()).toBeUndefined();
  });

  it("keeps a minimal exact review link after the full lease ages out", () => {
    const { env, ctx, task } = escalated();
    const issued_at = ctx.now().toISOString();
    const id = lease(ctx,task.id,1,ESC[0]!,"fulfilled");
    const review = escReview(ESC[0]!,id,"valid",{created:issued_at.slice(0,10)});
    importRepo(ctx,"archive","system:import",repoWith([...split,review]));
    env.clock.advance(7*86400000);
    expect(buildSnapshot(ctx).archived_review_links).toBeUndefined();
    env.clock.advance(1);
    const snapshot = buildSnapshot(ctx);
    expect(snapshot.leases.some(l=>l.id === id)).toBe(false);
    expect(snapshot.archived_review_links).toEqual([{review:review.data.id,lease:id,task:task.id,holder:ESC[0],issued_at}]);
    run(ctx.db,"UPDATE tasks SET flagged=1 WHERE id=?",task.id);
    expect(buildSnapshot(ctx).archived_review_links).toBeUndefined();
    run(ctx.db,"UPDATE tasks SET flagged=0,subject_round=2 WHERE id=?",task.id);
    expect(buildSnapshot(ctx).archived_review_links).toBeUndefined();
  });

  it("stays open while a slot is unclaimed, active, expired or released", () => {
    const { ctx, repo, task } = escalated();
    const a = lease(ctx, task.id, 1, ESC[0]!, "fulfilled");
    const withA = repoWith([...split, escReview(ESC[0]!, a, "valid")]);
    importRepo(ctx, "r2", "system:import", withA);
    expect(state(ctx, withA)).toBe("escalated-review"); // one slot unclaimed
    for (const st of ["active", "expired", "released", "revoked"]) {
      const b = lease(ctx, task.id, 2, ESC[1]!, st);
      const both = repoWith([...split, escReview(ESC[0]!, a, "valid"), escReview(ESC[1]!, b, "valid")]);
      importRepo(ctx, `r-${st}`, "system:import", both);
      expect(escalationClosedLookup(ctx)(F, 1), st).toBe(false);
      expect(state(ctx, both), st).toBe("escalated-review");
      run(ctx.db, "DELETE FROM leases WHERE id = ?", b);
    }
    expect(repo.findings.length).toBeGreaterThan(0);
  });

  it("stays open while a submitted escalation review is not yet on main (lease fulfilled, pull request unmerged)", () => {
    const { ctx, repo, task } = escalated();
    const a = lease(ctx, task.id, 1, ESC[0]!, "fulfilled");
    const b = lease(ctx, task.id, 2, ESC[1]!, "fulfilled");
    importRepo(ctx, "r2", "system:import", repo);
    expect(state(ctx, repo)).toBe("escalated-review"); // both submitted, neither merged
    const one = repoWith([...split, escReview(ESC[0]!, a, "valid")]);
    importRepo(ctx, "r3", "system:import", one);
    // With only the first escalation review, step 4 would already see 2 of 3 in support; it must wait for the second.
    expect(state(ctx, one)).toBe("escalated-review");
    expect(buildSnapshot(ctx).tasks.find(t=>t.id===task.id)).toMatchObject({
      slots:100,fulfilled:2,escalation_progress:{required:2,merged:1},
    });
    expect(escTask(ctx)?.base_state).toBe("open");
    expect(all(ctx.db, "SELECT 1 AS x FROM ledger WHERE subject = ?", F)).toEqual([]);
    // A review that cites some other lease, or belongs to another round, does not close the slot.
    const wrongLease = repoWith([...split, escReview(ESC[0]!, a, "valid"), escReview(ESC[1]!, "LSE-000002", "valid")]);
    importRepo(ctx, "r4", "system:import", wrongLease);
    expect(state(ctx, wrongLease)).toBe("escalated-review");
    const wrongRound = repoWith([...split, escReview(ESC[0]!, a, "valid"), escReview(ESC[1]!, b, "valid", { review_round: 2 })]);
    importRepo(ctx, "r5", "system:import", wrongRound);
    expect(escalationClosedLookup(ctx)(F, 1)).toBe(false);
    expect(buildSnapshot(ctx).tasks.find(t=>t.id===task.id)?.escalation_progress).toEqual({required:2,merged:1});
  });

  it.each([
    { name: "two more in support: 3 of 4, accepted by supermajority", verdicts: ["valid", "valid"] as const, want: "accepted" },
    { name: "two more against: 3 of 4, refuted by supermajority", verdicts: ["invalid", "invalid"] as const, want: "refuted" },
    { name: "one each: no supermajority, a maintainer decides", verdicts: ["valid", "invalid"] as const, want: "maintainer-decision" },
  ])("closes and runs step 4 once both escalation reviews are on main ($name)", ({ verdicts, want }) => {
    const { ctx, task } = escalated();
    const a = lease(ctx, task.id, 1, ESC[0]!, "fulfilled");
    const b = lease(ctx, task.id, 2, ESC[1]!, "fulfilled");
    const done = repoWith([...split, escReview(ESC[0]!, a, verdicts[0]), escReview(ESC[1]!, b, verdicts[1])]);
    const res = importRepo(ctx, "r2", "system:import", done);
    expect(escalationClosedLookup(ctx)(F, 1)).toBe(true);
    const out = deriveFinding(done.findings.find((x) => x.finding.data.id === F)!, deriveCtx(ctx));
    expect(out.state).toBe(want);
    expect(out.explanation).toMatch(/^step 4/);
    // The decided (or handed-over) finding closes its review tasks, the escalation task included.
    expect(escTask(ctx)?.base_state).toBe("done");
    // The snapshot carries the fact, and a snapshot consumer derives the same state from it.
    const snap = buildSnapshot(ctx);
    expect(snap.tasks.find(t=>t.id===task.id)?.escalation_progress).toEqual({required:2,merged:2});
    expect(snap.escalations_closed).toEqual([{ finding: F, round: 1 }]);
    const siteCtx = { ...deriveCtx(ctx), escalationClosed: escalationClosedFromSnapshot(snap) };
    expect(deriveFinding(done.findings.find((x) => x.finding.data.id === F)!, siteCtx).state).toBe(want);
    // Points settle only for a decided outcome.
    const posted = all<{ event: string }>(ctx.db, "SELECT event FROM ledger WHERE subject = ?", F).map((r) => r.event);
    if (want === "maintainer-decision") expect(posted).toEqual([]);
    else expect(posted).toContain(want === "accepted" ? "finding-accepted" : "finding-refuted");
    expect(res.ledger_posted > 0).toBe(want !== "maintainer-decision");
    // Stable on the next import.
    expect(importRepo(ctx, "r3", "system:import", done).ledger_posted).toBe(0);
    expect(state(ctx, done)).toBe(want);
  });
});

describe("escalationClosedFromSnapshot", () => {
  it("is false for everything when the snapshot has no such field (older snapshots) or a malformed one", () => {
    expect(escalationClosedFromSnapshot({})(F, 1)).toBe(false);
    expect(escalationClosedFromSnapshot({ escalations_closed: "x" })(F, 1)).toBe(false);
    expect(escalationClosedFromSnapshot({ escalations_closed: [null, { finding: 3, round: 1 }, { finding: F }, { finding: F, round: "1" }] })(F, 1)).toBe(false);
  });
  it("matches the finding and the round", () => {
    const closed = escalationClosedFromSnapshot({ escalations_closed: [{ finding: F, round: 2 }] });
    expect(closed(F, 2)).toBe(true);
    expect(closed(F, 1)).toBe(false);
    expect(closed("FND-000901", 2)).toBe(false);
  });
});

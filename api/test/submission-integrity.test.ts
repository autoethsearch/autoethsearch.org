import { describe, expect, it } from "vitest";
import { allAudit } from "../src/audit.ts";
import { all, get, run } from "../src/db.ts";
import { issueLease, leaseRow, linkSubmission, parseAgent, release, sweep as runSweep } from "../src/leases.ts";
import { control, handleEvent } from "../src/ops.ts";
import { requirePerson } from "../src/people.ts";
import { taskRow } from "../src/tasks.ts";
import { DAY, MIN } from "../src/util.ts";
import { AGENT, makeEnv } from "./helpers.ts";

async function setup(task = "TASK-000002") {
  const env = makeEnv();
  const { ctx } = env;
  const author = 9086;
  const token = await env.signIn(author, "owner");
  const issue = (name: string) => issueLease(ctx, requirePerson(ctx, author), taskRow(ctx, name)!, parseAgent(AGENT), "claim");
  const l = issue(task);
  const event = (type: string, pr: number, extra: Record<string, unknown> = {}) => handleEvent(ctx, { type, pr, ...extra }, "event");
  const open = (pr: number, extra: Record<string, unknown> = {}) => event("pr.opened", pr, { author, lease: l.id, ...extra });
  const link = (pr: number, body: Record<string, unknown> = {}) => linkSubmission(ctx, "u9086", l, { pr, ...body }, "link");
  const state = () => leaseRow(ctx, l.id)!.state;
  return { ...env, author, token, issue, l, event, open, link, state };
}

describe("verified submission receipts", () => {
  it("rejects foreign, closed, and cross-assignment PRs even when metadata later changes", async () => {
    const { ctx, l, open, event, issue, link } = await setup();
    const other = issue("unsolicited-finding");
    open(1, { author: 9087 });
    expect(() => link(1)).toThrow("pr-author-mismatch");
    open(2);
    event("pr.closed", 2);
    expect(() => link(2)).toThrow("pr-closed");
    open(3, { lease: other.id });
    expect(() => link(3)).toThrow("pr-linked-to-another-lease");
    expect(all(ctx.db, "SELECT * FROM submissions")).toHaveLength(0);
    open(4);
    link(4);
    run(ctx.db, "UPDATE prs SET lease = ? WHERE pr = 4", other.id);
    expect(() => linkSubmission(ctx, "u9086", other, { pr: 4 }, "link")).toThrow("pr-linked-to-another-lease");
    expect(all(ctx.db, "SELECT lease FROM submissions")).toEqual([{ lease: l.id }]);
  });

  it("accepts URL-only links before GitHub metadata without prematurely granting credit or losing receipt time", async () => {
    const { ctx, clock, req, token, l, open, state, author } = await setup();
    const pending = await req("POST", `/api/v1/leases/${l.id}/submissions`, {
      token, body: { pr_url: `https://github.com/${ctx.config.contentRepo}/pull/45` },
    });
    const data = await pending.json() as { receipt_time: string };
    expect(data).toMatchObject({ state: "active", pending: true });
    expect(all(ctx.db, "SELECT * FROM submissions")).toHaveLength(0);
    expect(all(ctx.db, "SELECT * FROM advisory WHERE kind = 'quick-submission'")).toHaveLength(0);
    release(ctx, author, l.id, { reason: "submitted" }, "release");
    clock.advance(90 * MIN);
    open(45);
    open(45);
    expect(state()).toBe("fulfilled");
    expect(release(ctx, author, l.id, { reason: "submitted" }, "retry")).toMatchObject({ replayed: true, lease: { state: "fulfilled" } });
    expect(all(ctx.db, "SELECT pr,receipt_time FROM submissions")).toEqual([{ pr: 45, receipt_time: data.receipt_time }]);
    expect(allAudit(ctx.db).filter(e => e.op === "lease.fulfill")).toHaveLength(1);
    expect(all(ctx.db, "SELECT * FROM pending_submissions")).toHaveLength(0);
  });

  it("keeps a late receipt without occupying an already reissued slot twice", async () => {
    const { ctx, link, author, l, open, state, signIn } = await setup();
    link(8);
    release(ctx, author, l.id, { reason: "submitted" }, "release");
    await signIn(9087, "replacement");
    const replacement = issueLease(ctx, requirePerson(ctx, 9087), taskRow(ctx, l.task)!, parseAgent(AGENT), "claim");
    expect(replacement.slot).toBe(l.slot);
    open(8);
    expect(state()).toBe("released");
    expect(leaseRow(ctx, replacement.id)?.state).toBe("active");
    expect(all(ctx.db, "SELECT pr FROM submissions")).toEqual([{ pr: 8 }]);
  });

  it("discards mismatched pending links, bounds pending requests, and expires them", async () => {
    const { ctx, link, open, state, clock, sweep } = await setup();
    link(10);
    open(10, { author: 9999 });
    expect(all(ctx.db, "SELECT * FROM pending_submissions")).toHaveLength(0);
    for (let n = 11; n <= 18; n++) expect(link(n)).toMatchObject({ pending: true });
    expect(link(11)).toMatchObject({ pending: true });
    expect(() => link(19)).toThrow("unverified-submissions");
    expect(state()).toBe("active");
    clock.advance(DAY + 1);
    sweep();
    expect(all(ctx.db, "SELECT * FROM pending_submissions")).toHaveLength(0);
    open(11);
    expect(all(ctx.db, "SELECT * FROM submissions")).toHaveLength(0);
  });

  it("suspension cancels unconfirmed receipts even when the owner is later reinstated", async () => {
    const { ctx, link, author, open, state } = await setup();
    link(1);
    for (const action of ["suspend", "unsuspend"]) control(ctx, "operator:test", { person: author, action, reason: "test" }, "control");
    open(1);
    expect(state()).toBe("revoked");
    expect(all(ctx.db, "SELECT * FROM submissions")).toHaveLength(0);
    expect(all(ctx.db, "SELECT * FROM pending_submissions")).toHaveLength(0);
  });

  it("checks side findings recovered through metadata without creating a finding record", async () => {
    const { ctx, l, link, author, event, state } = await setup("TASK-000001");
    const id = get<{id:string}>(ctx.db, "SELECT id FROM lease_ids WHERE lease = ? AND prefix = 'FND'", l.id)!.id;
    link(8);
    link(9);
    event("pr.merged", 8, { author, lease: l.id, finding_id: "FND-999999" });
    event("pr.merged", 9, { author, lease: l.id, finding_id: id });
    expect(state()).toBe("active");
    expect(all(ctx.db, "SELECT pr, finding_id, closing FROM submissions")).toEqual([{ pr: 9, finding_id: id, closing: 0 }]);
    expect(all(ctx.db, "SELECT * FROM intake")).toHaveLength(0);
  });

  it("keeps a side finding separate from the closing coverage PR when a URL arrives first", async () => {
    const { ctx, l, link, open, state } = await setup("TASK-000001");
    const id = get<{id:string}>(ctx.db, "SELECT id FROM lease_ids WHERE lease = ? AND prefix = 'FND'", l.id)!.id;
    link(50);
    open(50, { submission_gate: "passed", finding: { id, title: "Test", claim: "Claim", finding_type: "docs", claimed_severity: "low" } });
    expect(state()).toBe("active");
    expect(link(50)).toMatchObject({ closing: false });
    open(51);
    link(51);
    expect(state()).toBe("fulfilled");
    expect(all(ctx.db, "SELECT pr, closing FROM submissions ORDER BY pr")).toEqual([{ pr: 50, closing: 0 }, { pr: 51, closing: 1 }]);
  });
});

describe("closing submissions", () => {
  it("releases a fulfilled slot only after the replacement window and audits once", async () => {
    const { ctx, clock, open, link, event, state, sweep, l } = await setup();
    open(4);
    link(4);
    event("pr.closed", 4);
    clock.advance(ctx.policy.leases.grace_minutes * MIN - 1);
    sweep();
    expect(state()).toBe("fulfilled");
    clock.advance(1);
    expect(runSweep(ctx).released).toEqual([l.id]);
    expect(runSweep(ctx).released).toEqual([]);
    expect(state()).toBe("released");
    expect(allAudit(ctx.db).filter(e => e.op === "lease.release")).toMatchObject([{ prior_state: "fulfilled", new_state: "released" }]);
  });

  it.each(["open", "merged", "pending"])("protects a slot with an %s replacement", async kind => {
    const { ctx, clock, open, link, event, state, sweep } = await setup();
    open(1);
    link(1);
    if (kind !== "pending") open(2);
    link(2);
    if (kind === "merged") event("pr.merged", 2);
    event("pr.closed", 1, { lease_release: "time-exhausted" });
    clock.advance(ctx.policy.leases.grace_minutes * MIN + 1);
    sweep();
    expect(state()).toBe("fulfilled");
  });

  it("handles explicit stale close for the final PR once, without affecting unrelated leases", async () => {
    const { open, link, event, state, issue } = await setup();
    const other = issue("unsolicited-finding");
    open(1);
    link(1);
    event("pr.closed", 1, { lease_release: "time-exhausted", lease: other.id });
    expect(state()).toBe("fulfilled");
    const close = () => event("pr.closed", 1, { lease_release: "time-exhausted" });
    expect(close()).toMatchObject({ lease_release: { released: true } });
    expect(close()).toMatchObject({ lease_release: { released: false } });
    expect(state()).toBe("released");
  });
});

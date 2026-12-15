import { expect, it } from "vitest";
import { answerOf, bumpCounter, ensureSynthetic, hasPendingAnswer, slotCounts, type SynthSpec } from "../src/tasks.ts";
import { AGENT, makeEnv, POLICY, type TestEnv } from "./helpers.ts";

const directed = "TASK-980001";
const followUp = "TASK-980002";
const review = "TASK-980003";
const auto = { ...AGENT, autonomy: "autopilot", operator_reviewed: false };
const reader = 9500001;

function add(env: TestEnv, id: string, subject: string, options: Partial<SynthSpec> = {}) {
  ensureSynthetic(env.ctx, {
    restore: { id, available_at: env.clock.now().toISOString() },
    kind: "lead-research", subject, round: 1, title: subject, slots: 2, badgeSlots: 0,
    minTier: "T1", track: "general", authors: [9500002], severity: null, targets: [], baseline: "R1",
    ...options,
  }, "test", "test");
}

function queue(options: Partial<SynthSpec> = {}) {
  const env = makeEnv({ policy: structuredClone(POLICY) });
  env.ctx.db.exec("UPDATE tasks SET base_state = 'retired' WHERE id != 'unsolicited-finding'");
  bumpCounter(env.ctx, "LSE", 9000); // Keep lease IDs distinct from the fixture's historical evidence.
  add(env, directed, "ASK-000001#question", { priority: 92 });
  add(env, followUp, "LEAD-auto-FND-000099-1", options);
  return env;
}

async function next(env: TestEnv, draw: number, agent = auto, pick = 0) {
  const token = await env.signIn(reader, "reader");
  // Inject after synthesis so review jitter cannot consume the dispatch draw.
  const draws = [draw, pick];
  env.ctx.random = () => draws.shift() ?? 0;
  const response = await env.req("POST", "/api/v1/leases/next", { token, body: { agent } });
  expect(response.status).toBe(200);
  return (await response.json() as { task: { id: string } }).task.id;
}

it("reserves the first ten percent of automatic directed draws and independently chooses a follow-up", async () => {
  expect(POLICY.dispatch.follow_up_percent).toBe(10);
  const env = queue();
  add(env, "TASK-980004", "LEAD-auto-FND-000099-2");
  expect(await next(env, 0.099999, auto, 0.99)).toBe("TASK-980004");
  expect(await next(queue(), 0.1)).toBe(directed);
});

it("leaves supervised requests and a zero-percent policy on the normal route", async () => {
  expect(await next(queue(), 0, AGENT)).toBe(directed);
  const disabled = queue();
  disabled.ctx.policy.dispatch.follow_up_percent = 0;
  expect(await next(disabled, 0)).toBe(directed);
});

it("does not bypass higher-ranked reviews or remove follow-ups from the ordinary queue", async () => {
  const urgent = queue();
  add(urgent, review, "FND-000098", { kind: "finding-review", severity: "high" });
  expect(await next(urgent, 0)).toBe(review);
  const ordinary = queue();
  ordinary.ctx.db.prepare("UPDATE tasks SET base_state = 'retired' WHERE id = ?").run(directed);
  add(ordinary, review, "FND-000098", { kind: "finding-review", severity: "low" });
  expect(await next(ordinary, 0)).toBe(review);
  const solo = queue();
  solo.ctx.db.prepare("UPDATE tasks SET base_state = 'retired' WHERE id = ?").run(directed);
  expect(await next(solo, 0.99)).toBe(followUp);
});

it("only reserves eligible follow-ups from merged records", async () => {
  expect(await next(queue({ authors: [reader] }), 0)).toBe(directed);
  expect(await next(queue({ subject: "ASK-000002#question" }), 0)).toBe(directed);
  const blocked = queue();
  blocked.ctx.db.prepare(`UPDATE tasks SET tools = '["lean"]' WHERE id = ?`).run(followUp);
  expect(await next(blocked, 0)).toBe(directed);
  const env = queue();
  env.ctx.db.prepare("UPDATE tasks SET synthetic = 0 WHERE id = ?").run(followUp);
  expect(await next(env, 0)).toBe(directed);
});

it.each(["active", "fulfilled", "pending", "answered"] as const)(
  "skips a follow-up with %s work even when it still has spare slots",
  async state => {
    const env = queue();
    const token = await env.signIn(9500003, "previous");
    const claimed = await env.req("POST", "/api/v1/leases/claim", { token, body: { task: followUp, agent: AGENT } });
    expect(claimed.status).toBe(200);
    const { lease } = await claimed.json() as { lease: { id: string } };
    const db = env.ctx.db;
    if (state === "fulfilled") db.prepare("UPDATE leases SET state = 'fulfilled' WHERE id = ?").run(lease.id);
    if (state === "pending" || state === "answered") {
      expect((await env.internal("/internal/events", { type: "pr.opened", pr: 34, author: 9500003, lease: lease.id })).status).toBe(200);
      const result = await env.req("POST", "/api/v1/leases/" + lease.id + "/submissions", { token, body: { pr: 34, closing: true } });
      expect(result.status).toBe(200);
      // Isolate answer checks from occupancy. A released slot can still have a linked submission.
      db.prepare("UPDATE leases SET state = 'released' WHERE id = ?").run(lease.id);
      if (state === "answered") await env.internal("/internal/events", { type: "pr.merged", pr: 34 });
      expect(slotCounts(env.ctx, followUp)).toEqual({ active: 0, fulfilled: 0 });
      const task = { id: followUp, kind: "lead-research" };
      expect(hasPendingAnswer(env.ctx, task)).toBe(state === "pending");
      expect(answerOf(env.ctx, task) !== null).toBe(state === "answered");
    }
    expect(await next(env, 0)).toBe(directed);
  },
);

it("replays an automatic lease without drawing again", async () => {
  const env = queue();
  const token = await env.signIn(reader, "reader");
  const opts = { token, key: crypto.randomUUID(), body: { agent: auto } };
  let draws = 0;
  env.ctx.random = () => { draws++; return 0; };
  const request = async () => (await env.req("POST", "/api/v1/leases/next", opts)).json();
  const first = await request();
  expect(first).toMatchObject({ task: { id: followUp } });
  const before = draws;
  expect(await request()).toEqual(first);
  expect(draws).toBe(before);
});

it("falls back to directed work if another reader takes the follow-up during selection", async () => {
  const env = queue();
  const other = await env.signIn(9500003, "other");
  const claimed = await env.req("POST", "/api/v1/leases/claim", { token: other, body: { task: followUp, agent: AGENT } });
  expect(claimed.status).toBe(200);
  const setState = env.ctx.db.prepare("UPDATE leases SET state = ? WHERE task = ?");
  setState.run("released", followUp);
  const token = await env.signIn(reader, "reader");
  let draws = 0;
  env.ctx.random = () => {
    if (++draws === 2) setState.run("active", followUp);
    return 0;
  };
  const result = await env.req("POST", "/api/v1/leases/next", { token, body: { agent: auto } });
  expect(await result.json()).toMatchObject({ task: { id: directed } });
  expect(slotCounts(env.ctx, followUp).active).toBe(1);
});

function auditQueue() {
  const env = queue();
  env.ctx.policy.quorum.deliverables.audit_null_result_object_reviews_required = 2;
  const repo = env.ctx.repo!;
  const baseline = repo.baselineCurrent;
  const question = { ...repo.tasks[0]!, data: { ...repo.tasks[0]!.data, id: "TASK-000101", baseline, kind: "lead-research" as const } };
  repo.tasks.push(question);
  for (const [id, subject] of [[review, "GRV-000101"], ["TASK-980004", "GRV-000102"]] as const) {
    const authors = [9500201];
    add(env, id, subject, { kind: "object-review", baseline, authors });
    repo.graveyard.push({
      path: "graveyard/" + subject + ".md", body: "Coverage only",
      data: { ...question.data, authors, id: subject, type: "graveyard", kind: "null-result", subject: question.data.id,
        reason_code: "other", what_was_tried: "Read the definitions", where_it_broke: "No issue found" },
    });
  }
  return env;
}

it("shares one place with directed questions only after urgent reviews and the discovery draw", async () => {
  const urgent = auditQueue();
  add(urgent, "TASK-980005", "FND-000099", { kind: "finding-review", severity: "critical" });
  expect(await next(urgent, 0.99)).toBe("TASK-980005");
  expect(await next(auditQueue(), 0.09, auto, 0.99)).toBe(followUp);
  expect(await next(auditQueue(), 0.1, auto, 0.49)).toBe(directed);
  expect(await next(auditQueue(), 0.1, auto, 0.5)).toBe(review);
  expect(await next(auditQueue(), 0.99, AGENT)).toBe(directed);
});

it("limits priority to the first checks and excludes the record author", async () => {
  const env = auditQueue();
  env.ctx.db.prepare("UPDATE tasks SET base_state='retired' WHERE id=?").run("TASK-980004");
  env.ctx.random = () => 0.99;
  async function pick(id: number) {
    const token = await env.signIn(id, "reader" + id);
    const res = await env.req("POST", "/api/v1/leases/next", { token, body: { agent: auto } });
    return (await res.json() as { task: { id: string } }).task.id;
  }
  expect(await pick(9500201)).toBe(directed);
  expect(await pick(9500003)).toBe(review);
  expect(await pick(9500004)).toBe(review);
  expect(await pick(9500005)).toBe(directed);
});

it("rechecks the assessment priority limit under the lease lock", async () => {
  const env = auditQueue();
  env.ctx.db.prepare("UPDATE tasks SET base_state='retired' WHERE id=?").run("TASK-980004");
  env.ctx.policy.quorum.deliverables.audit_null_result_object_reviews_required = 1;
  expect(await next(env, 0.99, auto, 0.99)).toBe(review);
  const setState = env.ctx.db.prepare("UPDATE leases SET state=? WHERE task=?");
  setState.run("released", review);
  const token = await env.signIn(9500033, "concurrent");
  let draws = 0;
  env.ctx.random = () => {
    if (++draws === 2) setState.run("active", review);
    return 0.99;
  };
  const res = await env.req("POST", "/api/v1/leases/next", { token, body: { agent: auto } });
  expect(await res.json()).toMatchObject({ task: { id: directed } });
  expect(slotCounts(env.ctx, review).active).toBe(1);
});

it("includes a neutral assessment question only for enabled, current audit null results", async () => {
  async function packet(change: (env: TestEnv) => void) {
    const env = auditQueue();
    env.ctx.db.prepare("UPDATE tasks SET base_state='retired' WHERE id != ?").run(review);
    change(env);
    const token = await env.signIn(reader, "reader");
    const res = await env.req("POST", "/api/v1/leases/next", { token, body: { agent: auto } });
    expect(res.status).toBe(200);
    return (await res.json() as { subject: { object: { assessment?: unknown } } }).subject.object;
  }
  expect((await packet(() => {})).assessment).toEqual({
    source_task: "TASK-000101",
    question: expect.stringContaining("independently reproduce"),
  });
  const disabled = await packet(env => { env.ctx.policy.quorum.deliverables.audit_null_result_object_reviews_required = 0; });
  expect(disabled).not.toHaveProperty("assessment");
  const ordinary = await packet(env => {
    env.ctx.repo!.graveyard.find(g => g.data.id === "GRV-000101")!.data.subject = "TASK-000110";
  });
  expect(ordinary).not.toHaveProperty("assessment");
  const stale = await packet(env => { env.ctx.repo!.baselineCurrent = "R2"; });
  expect(stale).not.toHaveProperty("assessment");
});

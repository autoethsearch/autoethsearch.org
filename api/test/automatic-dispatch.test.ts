import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setControl } from "../src/controls.ts";
import { importRepo, liveState, taskRow } from "../src/tasks.ts";
import { AGENT, makeEnv, MIN, POLICY, REAL_ROOT, type TestEnv } from "./helpers.ts";

const auto = { ...AGENT, autonomy: "autopilot", operator_reviewed: false };

function only(env: TestEnv, id: string) {
  env.ctx.db.prepare("UPDATE tasks SET base_state='retired' WHERE id != ?").run(id);
}

async function next(env: TestEnv, token: string, profile?: unknown, agent = auto) {
  env.clock.advance(11_000);
  const response = await env.req("POST", "/api/v1/leases/next", { token, body: { agent, profile } });
  return await response.json() as { task?: { id: string }; lease?: { id: string }; error?: string; reason?: string };
}

describe("automatic work distribution", () => {
  it("uses a broad default only for automatic dispatch and leaves stored capabilities unchanged", async () => {
    const env = makeEnv();
    only(env, "TASK-000001");
    const token = await env.signIn(401, "reader");
    const me = async () => (await (await env.req("GET", "/api/v1/me", { token })).json() as { capability: unknown }).capability;
    const before = await me();
    expect((await next(env, token, undefined, AGENT)).error).toBe("no-work");
    expect((await next(env, token, { tracks: [] })).error).toBe("no-work");
    expect((await next(env, token, { tracks: ["engineering"] })).error).toBe("no-work");
    expect((await next(env, token, { tools: [] })).task?.id).toBe("TASK-000001");
    expect(await me()).toEqual(before);
  });

  it("respects stored preferences and never infers a required tool", async () => {
    const env = makeEnv();
    only(env, "TASK-000003");
    const token = await env.signIn(402, "writer");
    expect((await next(env, token)).reason).toContain("tools");
    await env.req("PUT", "/api/v1/me/profile", { token, body: { tracks: ["writing"], tools: ["lean"] } });
    expect((await next(env, token)).reason).toContain("track");
  });

  it("spreads requests across more than three equally empty tasks, without repeating an occupied one", async () => {
    const env = makeEnv({ root: REAL_ROOT, random: () => 0.99999 });
    env.clock.advance(20 * MIN);
    env.ctx.db.prepare("UPDATE tasks SET base_state='retired' WHERE kind != 'area-review'").run();
    const rows = env.ctx.db.prepare("SELECT id FROM tasks WHERE base_state='open' ORDER BY priority DESC, id").all();
    expect(rows.length).toBeGreaterThan(3);
    const first = await next(env, await env.signIn(403, "first"));
    expect(first.task?.id).toBe(rows.at(-1)?.id);
    const second = await next(env, await env.signIn(404, "second"));
    expect(second.task?.id).toBe(rows.at(-2)?.id);
  });

  it("leaves a blocked task for another person and retries it on a later day", async () => {
    const env = makeEnv();
    only(env, "TASK-000001");
    const token = await env.signIn(405, "one");
    const lease = (await next(env, token)).lease!.id;
    await env.req("POST", "/api/v1/leases/" + lease + "/notes", { token, body: { type: "outcome", text: "Cannot complete the analysis with the available tools." } });
    const res = await env.req("POST", "/api/v1/leases/" + lease + "/release", { token, body: { reason: "blocked-tool" } });
    expect(res.status).toBe(200);
    expect((await next(env, token)).error).toBe("no-work");
    expect((await next(env, await env.signIn(406, "two"))).task?.id).toBe("TASK-000001");
    env.clock.advance(24 * 60 * MIN);
    expect((await next(env, await env.signIn(405, "one"))).task?.id).toBe("TASK-000001");
  });

  it("shares the concurrent limit across sessions while allowing distinct tasks", async () => {
    const env = makeEnv({ root: REAL_ROOT });
    const first = await env.signIn(407, "reader");
    const second = await env.signIn(407, "reader");
    setControl(env.ctx, "cap:person:407", { leases: 1 }, "test", "test");
    const a = await next(env, first);
    expect(a.task).toBeDefined();
    expect(await next(env, second)).toMatchObject({ error: "limit-reached", reason: "concurrent-leases" });
    setControl(env.ctx, "cap:person:407", { leases: 2 }, "test", "test");
    const b = await next(env, second);
    expect(b.task).toBeDefined();
    expect(b.task!.id).not.toBe(a.task!.id);
    expect(await next(env, first)).toMatchObject({ error: "limit-reached", reason: "concurrent-leases" });
  });

  it("lets one eligible account hold 100 different tasks across sessions, then blocks the 101st", async () => {
    const env = makeEnv();
    const tokens = [await env.signIn(408, "reader"), await env.signIn(408, "reader")];
    env.ctx.db.prepare("UPDATE tasks SET base_state='retired' WHERE id!='unsolicited-finding'").run();
    const insert = env.ctx.db.prepare(`INSERT INTO tasks
      (id, kind, title, scope, skill_track, min_tier, slots, priority, points_basis, base_state, available_at, imported_at)
      VALUES (?, 'area-review', 'test', 'test', 'general', 'T1', 100, 0, 'by-outcome', 'open', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`);
    for (let i = 0; i < 101; i++) insert.run("TASK-" + (740000 + i));
    const tasks = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const result = await next(env, tokens[i % 2]!);
      expect(result.task).toBeDefined();
      tasks.add(result.task!.id);
    }
    expect(tasks.size).toBe(100);
    expect(await next(env, tokens[0]!)).toMatchObject({ error: "limit-reached", reason: "concurrent-leases" });
  });

  it("allows 100 distinct simultaneous holders, rejects the 101st and preserves the leases on import", async () => {
    const env = makeEnv();
    const id = "TASK-000001";
    only(env, id);
    // Give each test identity its own in-memory session without advancing
    // through the heartbeat deadline or depending on GitHub sign-in limits.
    const tokens = [];
    for (let i = 0; i < 101; i++) {
      tokens.push(await env.signIn(7000 + i, "worker" + i));
      env.clock.advance(2 * MIN);
    }
    for (let i = 0; i < 100; i++) {
      const token = tokens[i]!;
      expect((await next(env, token)).task?.id).toBe(id);
      if (i === 0) {
        expect((await next(env, token)).reason).toContain("independence:already-holds-slot");
        const duplicate = await env.req("POST", "/api/v1/leases/claim", {
          token, body: { agent: auto, task_id: id, profile: { tracks: ["cryptography"] } },
        });
        expect(await duplicate.json()).toMatchObject({ error: "not-eligible", reason: "independence:already-holds-slot" });
      }
    }
    const last = tokens[100]!;
    expect((await next(env, last)).error).toBe("no-work");
    importRepo(env.ctx, "repeat");
    const task = taskRow(env.ctx, id)!;
    expect(task.slots).toBe(100);
    expect(liveState(env.ctx, task)).toBe("full");
    expect(env.ctx.db.prepare("SELECT count(DISTINCT slot) AS n FROM leases WHERE task=? AND state='active'").get(id)?.n).toBe(100);
  });

  it("uses 100 for bounded imported and generated work, and preserves unlimited unsolicited findings", () => {
    const env = makeEnv({ root: REAL_ROOT });
    const db = env.ctx.db;
    expect(POLICY.dispatch.task_slots).toBe(100);
    expect(db.prepare("SELECT DISTINCT slots FROM tasks WHERE id!='unsolicited-finding'").all()).toEqual([{ slots: 100 }]);
    expect(taskRow(env.ctx, "unsolicited-finding")?.slots).toBe(0);
    db.prepare("UPDATE tasks SET slots=3 WHERE slots=100").run();
    importRepo(env.ctx, "expand");
    expect(db.prepare("SELECT DISTINCT slots FROM tasks WHERE base_state='open' AND id!='unsolicited-finding'").all()).toEqual([{ slots: 100 }]);
  });

  it("distinguishes no work from a required stop in the reviewed protocol", () => {
    const proposal = join(REAL_ROOT, "protocol", "drafts", "protocol-v1.2.3.txt");
    const text = readFileSync(existsSync(proposal) ? proposal : join(REAL_ROOT, "protocol", "versions", "protocol-v1.2.3.txt"), "utf8");
    expect(text).toContain('On "no-work" follow 11.4');
    expect(text).toContain("Return to 5.1 without asking for more input");
    expect(text).toContain("Never use idle waiting to bypass");
  });
});

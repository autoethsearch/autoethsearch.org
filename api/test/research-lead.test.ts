import { expect, it } from "vitest";
import { seedTask } from "@sphincs/checker";
import { directions, leads } from "@sphincs/checker/agenda";
import { dailyLead } from "../src/research-lead.ts";
import { leaseRow, workPacket } from "../src/leases.ts";
import { taskRow } from "../src/tasks.ts";
import { AGENT, makeEnv, REAL_ROOT } from "./helpers.ts";

const auto = { ...AGENT, autonomy: "autopilot", operator_reviewed: false };

it("recognizes the fifteen current seeded research tasks only", () => {
  const { ctx } = makeEnv({ root: REAL_ROOT });
  const baseline = ctx.repo!.baselineCurrent;
  const date = "2026-12-10";
  for (let topic=0;topic<15;topic++) {
    const t = taskRow(ctx, seedTask(baseline, 101 + topic))!;
    expect(dailyLead(ctx,t,date)).toEqual({topic, baseline, day: date});
  }
  const task = taskRow(ctx, seedTask(baseline, 101))!;
  for (const change of [{ synthetic: 1 }, { flagged: 1 }, { kind: "object-review" },
    { kind: "area-review" }, { path: null }, { baseline: "R99" }, { id: seedTask(baseline, 116) }]) {
    expect(dailyLead(ctx,{ ...task, ...change },date)).toBeUndefined();
  }
});

it("rotates the specialist brief by UTC day without changing eligibility, slots or payment", async () => {
  const { ctx, clock, req, signIn } = makeEnv({ root: REAL_ROOT });
  const task = seedTask(ctx.repo!.baselineCurrent, 105);
  ctx.db.prepare("UPDATE tasks SET base_state=CASE WHEN id=? THEN 'open' ELSE 'retired' END").run(task);
  async function next(id: number, agent = auto) {
    const token = await signIn(id, "worker" + id);
    const result = await req("POST", "/api/v1/leases/next", {
      token, body: { agent, profile: { tracks: ["cryptography"], tools: [] } },
    });
    expect(result.status).toBe(200);
    return await result.json() as { lease: {id:string; points_locked: number | null}; research_lead?: { area: string } };
  }
  expect(await next(8201, AGENT)).not.toHaveProperty("research_lead");
  const first = await next(8202);
  expect(first.research_lead).toMatchObject({
    area: leads.crypto, focus: directions[4][1], day_utc: "2026-12-10", optional: true,
  });
  const second = await next(8203);
  expect(second).not.toHaveProperty("research_lead");
  expect(first.lease.points_locked).toBe(second.lease.points_locked);
  ctx.db.prepare("UPDATE leases SET state='released' WHERE id=?").run(first.lease.id);
  expect(await next(8204)).not.toHaveProperty("research_lead");
  clock.advance(12 * 60 * 60 * 1000);
  expect((await next(8205)).research_lead).toMatchObject({ day_utc: "2026-12-11" });
  expect(workPacket(ctx, leaseRow(ctx, first.lease.id)!).research_lead).toEqual(first.research_lead);
});

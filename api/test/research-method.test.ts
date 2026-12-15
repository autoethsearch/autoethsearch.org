import { expect, it } from "vitest";
import { leaseRow, workPacket } from "../src/leases.ts";
import { AGENT, makeEnv } from "./helpers.ts";

const auto = { ...AGENT, autonomy: "autopilot", operator_reviewed: false };

it("spreads optional approaches while respecting task, baseline and active or submitted work", async () => {
  const { ctx, req, signIn } = makeEnv();
  const task = "TASK-000001";
  ctx.db.prepare("UPDATE tasks SET base_state='retired' WHERE id<>?").run(task);
  async function next(id: number, agent = auto) {
    const token = await signIn(id, "user" + id);
    const response = await req("POST", "/api/v1/leases/next", {
      token, body: { agent, profile: { tracks: ["cryptography"], tools: [] } },
    });
    expect(response.status).toBe(200);
    return await response.json() as { lease: {id:string}; suggested_method?: { id: string } };
  }
  expect(await next(9201, AGENT)).not.toHaveProperty("suggested_method");
  const a = await next(9202);
  expect(a.suggested_method).toMatchObject({ id: "model", optional: true });
  const b = await next(9203);
  expect(b.suggested_method?.id).toBe("specification");
  expect(workPacket(ctx, leaseRow(ctx, a.lease.id)!).suggested_method).toEqual(a.suggested_method);
  ctx.db.prepare("UPDATE leases SET state='fulfilled' WHERE id=?").run(a.lease.id);
  expect((await next(9204)).suggested_method?.id).toBe("assumptions");
  ctx.db.prepare("UPDATE leases SET state='released' WHERE id=?").run(b.lease.id);
  expect((await next(9205)).suggested_method?.id).toBe("specification");
  ctx.db.prepare("UPDATE tasks SET baseline='R2' WHERE id=?").run(task);
  expect((await next(9206)).suggested_method?.id).toBe("model");
});

it("keeps independent reviewers free of suggested approaches", async () => {
  const { ctx, req, signIn, clock } = makeEnv();
  ctx.db.prepare("UPDATE tasks SET base_state='retired' WHERE kind<>'finding-review'").run();
  clock.advance(16 * 60_000);
  const token = await signIn(9207, "reviewer");
  const response = await req("POST", "/api/v1/leases/next", { token, body: { agent: auto } });
  expect(response.status).toBe(200);
  const packet = await response.json();
  expect(packet).toMatchObject({ task: { kind: "finding-review" } });
  expect(packet).not.toHaveProperty("suggested_method");
});

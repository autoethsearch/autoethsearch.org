import { expect, it } from "vitest";
import { sweep } from "../src/leases.ts";
import { AGENT, makeEnv, MIN, POLICY, type TestEnv } from "./helpers.ts";

const task = "TASK-000001";
const claim = (env: TestEnv, token: string, id = task) =>
  env.req("POST", "/api/v1/leases/claim", { token, body: { agent: AGENT, task: id, profile: { tracks: ["cryptography", "engineering"], tools: ["python"] } } });

it("bounds device bursts while retaining separate address limits", async () => {
  const env = makeEnv();
  const start = (ip: number) => env.req("POST", "/api/v1/auth/device/start", {
    key: null, headers: { "x-forwarded-for": "192.0.2." + ip },
  });
  for (let ip = 1; ip <= 2; ip++) {
    for (let i = 0; i < 30; i++) expect((await start(ip)).status).toBe(200);
    expect((await start(ip)).status).toBe(429);
  }
  for (let i = 0; i < 30; i++) expect((await start(3)).status).toBe(429);
  env.clock.advance(120);
  expect((await start(3)).status).toBe(200);
  expect((await start(1)).status).toBe(429);
  expect(env.gh.starts).toBe(61);
  env.ctx.db.close();
});

it("slows research during a PR backlog without suppressing unsolicited findings", async () => {
  const policy = structuredClone(POLICY);
  policy.dispatch.open_pr_pause_threshold = 1;
  const env = makeEnv({ policy });
  const token = await env.signIn(8801, "tester");
  env.ctx.db.prepare("INSERT INTO prs(pr,author,state,updated_at) VALUES (9,8802,'open',?)").run(env.ctx.now().toISOString());
  expect(await (await claim(env, token)).json()).toMatchObject({ error: "no-work", reason: "review-queue-busy" });
  expect(await (await claim(env, token, "unsolicited-finding")).json()).toHaveProperty("lease.id");
  env.ctx.db.exec("UPDATE prs SET state='closed'");
  expect(await (await claim(env, token)).json()).toHaveProperty("lease.id");
  env.ctx.db.close();
});

it("advances the heartbeat cursor only over the page actually read", async () => {
  const env = makeEnv();
  const token = await env.signIn(8801, "tester");
  const { lease } = await (await claim(env, token)).json() as { lease: { id: string } };
  const db = env.ctx.db;
  const note = db.prepare("INSERT INTO notes(lease,task,author,type,content,at) VALUES (?,?,?,'approach','A note',?)");
  for (let i = 1; i <= 101; i++) {
    note.run(i === 100 ? lease.id : "LSE-000022", task, i === 100 ? 8801 : 8802, env.ctx.now().toISOString());
  }
  const beat = async (seq: number, cursor: number) => {
    env.clock.advance(6 * MIN);
    return (await env.req("POST", "/api/v1/leases/" + lease.id + "/heartbeat", { token, body: { seq, cursor } })).json();
  };
  expect(await beat(1, 0)).toMatchObject({ cursor: 100 });
  expect(await beat(2, 100)).toMatchObject({ cursor: 101, notes: [{ seq: 101 }] });
  db.close();
});

it("settles only the requested lease, then the timer expires unrelated leases", async () => {
  const env = makeEnv();
  const token = await env.signIn(8801, "tester");
  const { lease } = await (await claim(env, token)).json() as { lease: { id: string } };
  const other = await env.signIn(8802, "second");
  expect(await (await claim(env, other)).json()).toHaveProperty("lease.id");
  const db = env.ctx.db;
  const counts = () => db.prepare("SELECT active, fulfilled FROM task_occupancy WHERE task=?").get(task);
  expect(counts()).toMatchObject({ active: 2, fulfilled: 0 });
  db.prepare("UPDATE leases SET expires_at=?").run(env.ctx.now().toISOString());
  const res = await env.req("POST", "/api/v1/leases/" + lease.id + "/heartbeat", { token, body: { seq: 1, cursor: 0 } });
  expect(await res.json()).toMatchObject({ state: "expired" });
  expect(counts()).toMatchObject({ active: 1 });
  expect(sweep(env.ctx).expired).toHaveLength(1);
  expect(counts()).toMatchObject({ active: 0 });
  db.prepare("UPDATE leases SET state='fulfilled' WHERE id=?").run(lease.id);
  expect(counts()).toMatchObject({ active: 0, fulfilled: 1 });
  db.prepare("UPDATE leases SET task='TASK-000002' WHERE id=?").run(lease.id);
  expect(counts()).toMatchObject({ active: 0, fulfilled: 0 });
  db.exec("DELETE FROM leases");
  expect(db.prepare("SELECT SUM(active+fulfilled) AS n FROM task_occupancy").get()?.n).toBe(0);
  db.close();
});

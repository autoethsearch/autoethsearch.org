// Local only. Run with node_modules/.bin/vitest run --config api/scale.config.ts
// The fake GitHub client, synthetic identities and SQLite database never leave this process.
import { expect, it } from "vitest";
import { AGENT, makeEnv, MIN } from "./helpers.ts";
import { sha256 } from "../src/util.ts";
import { tx } from "../src/db.ts";
import { sweep } from "../src/leases.ts";

it("keeps 100 concurrent website sign-ins, profile edits and sign-outs separate", async () => {
  const env = makeEnv();
  try {
    const participants = Array.from({length:100}, async (_, i) => {
      const login = "participant" + i;
      const code = env.gh.addUser(3000000 + i, login);
      const headers = { "x-forwarded-for": `2001:db8:${i.toString(16)}::1` };
      const start = await env.req("GET", "/auth/github/settings", { headers });
      expect(start.status).toBe(302);
      const state = new URL(start.headers.get("location")!).searchParams.get("state");
      const callback = await env.req("GET", `/auth/github/callback?state=${state}&code=${code}`, {
        headers: { ...headers, cookie: start.headers.getSetCookie()[0]!.split(";")[0]! },
      });
      expect(callback.status).toBe(303);
      expect(callback.headers.get("location")).toBe("/settings/");
      const cookie = (key: string) => callback.headers.getSetCookie()
        .find(c => c.startsWith("__Host-sphincs_" + key + "="))!.split(";")[0]!;
      const session = { ...headers, cookie: cookie("session") };
      const mutation = { ...session, origin: env.ctx.config.siteOrigin, "x-csrf-token": cookie("csrf").split("=")[1]! };
      const profile = { capability: { languages: ["Fixture" + i] } };
      const edit = await env.req("PUT", "/api/v1/me/profile", { headers: mutation, body: profile });
      expect(edit.status).toBe(200);
      const me = await env.req("GET", "/api/v1/me", { headers: session });
      expect(await me.json()).toMatchObject({ login, ...profile });
      const logout = await env.req("DELETE", "/api/v1/auth/sessions/current", { headers: mutation, body: {} });
      expect(logout.status).toBe(200);
      expect((await env.req("GET", "/api/v1/me", { headers: session })).status).toBe(401);
    });
    const results = await Promise.allSettled(participants);
    for (const result of results) if (result.status === "rejected") throw result.reason;
  } finally { env.ctx.db.close(); }
}, 30_000);

it("admits 15,000 evenly spaced device sign-ins over a simulated hour", async () => {
  const env = makeEnv();
  try {
    for (let i = 0; i < 15_000; i++) {
      env.gh.next = env.gh.addUser(3000000 + i, "participant" + i);
      const res = await env.req("POST", "/api/v1/auth/device/start", {
        key: null, headers: { "x-forwarded-for": `2001:db8:${i.toString(16)}::1` },
      });
      if (res.status !== 200) throw new Error(`Start ${i} returned ${res.status}`);
      const { poll_token } = await res.json() as { poll_token: string };
      const signedIn = await env.req("POST", "/api/v1/auth/device/poll", {
        key: null, headers: { "x-forwarded-for": `2001:db8:${i.toString(16)}::1` }, body: { poll_token },
      });
      if (signedIn.status !== 200 || !(await signedIn.json() as { access_token?: string }).access_token) {
        throw new Error(`Sign-in ${i} returned ${signedIn.status}`);
      }
      env.clock.advance(240);
    }
    expect(env.gh.starts).toBe(15_000);
  } finally { env.ctx.db.close(); }
}, 240_000);

for (const size of [50_000, 100_000]) {
  it(`processes one in-process heartbeat from each of ${size} active accounts`, async () => {
    const env = makeEnv();
    const { ctx } = env;
    const db = ctx.db;
    const now = ctx.now().toISOString();
    const deadline = new Date(ctx.now().getTime() + 60 * MIN).toISOString();
    const people = db.prepare("INSERT INTO people(id,login,created_at,tier,updated_at) VALUES (?,?,?,'T1',?)");
    const sessions = db.prepare("INSERT INTO sessions(id,person,role,channel,access_hash,access_expires,created_at,authenticated_at) VALUES(?,?,'contributor','device',?,?,?,?)");
    const tasks = db.prepare("INSERT INTO tasks(id,kind,title,scope,skill_track,min_tier,slots,points_basis,base_state,available_at,imported_at) VALUES (?,'area-review','Fixture','Fixture','general','T1',100,'by-outcome','open',?,?)");
    const leases = db.prepare("INSERT INTO leases(id,task,slot,holder,kind,agent,issued_at,last_heartbeat_at,expires_at,hard_deadline,state,last_checkpoint_at) VALUES(?,?,?,?,'area-review',?,?,?,?,?,'active',?)");
    try {
      tx(db, () => {
        db.exec("UPDATE tasks SET base_state='retired'");
        for (let i = 0; i < size; i++) {
          const id = 2000000 + i;
          const task = "TASK-" + (500000 + Math.floor(i / 100));
          if (i % 100 === 0) tasks.run(task, now, now);
          people.run(id, "fixture" + i, now, now);
          sessions.run("sim" + i, id, sha256("sim" + i), deadline, now, now);
          leases.run("LSE-" + (100000 + i), task, i % 100 + 1, id, JSON.stringify(AGENT), now, now, deadline, deadline, now);
        }
      });
      env.clock.advance(10 * MIN);
      const start = performance.now();
      const elapsed: number[] = [];
      for (let i = 0; i < size; i++) {
        const begin = performance.now();
        const res = await env.req("POST", "/api/v1/leases/LSE-" + (100000 + i) + "/heartbeat", {
          token: "sim" + i, body: { seq: 1, cursor: 0 },
        });
        if (res.status !== 200) throw new Error(`Heartbeat ${i} returned ${res.status}`);
        elapsed.push(performance.now() - begin);
      }
      const seconds = (performance.now() - start) / 1000;
      elapsed.sort((a,b) => a - b);
      expect(db.prepare("SELECT COUNT(*) AS n FROM leases WHERE hb_seq=1").get()?.n).toBe(size);
      const before = performance.now();
      sweep(ctx);
      const sweepMs = performance.now() - before;
      const idle = performance.now();
      const next = await env.req("POST", "/api/v1/leases/next", { token: "sim0", body: { agent: AGENT } });
      expect(await next.json()).toMatchObject({ error: "no-work" });
      const idleCheckMs = performance.now() - idle;
      db.exec("UPDATE leases SET state='released', release_reason='other' WHERE slot=100");
      env.clock.advance(MIN);
      const open = performance.now();
      const assigned = await env.req("POST", "/api/v1/leases/next", { token: "sim0", body: { agent: AGENT } });
      expect(await assigned.json()).toHaveProperty("lease.id");
      const openCheckMs = performance.now() - open;
      console.log(JSON.stringify({ size, seconds, heartbeatsPerSecond: size / seconds, p95ms: elapsed[Math.floor(size * .95)], sweepMs, idleCheckMs, openCheckMs }));
    } finally { db.close(); }
  }, 600_000);
}

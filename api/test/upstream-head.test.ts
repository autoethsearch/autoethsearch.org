import { expect, it } from "vitest";
import { MAIN_PIN_KEYS } from "@sphincs/checker";
import { setControl } from "../src/controls.ts";
import { statusTool } from "../src/mcp/tools.ts";
import { statusObject } from "../src/snapshot.ts";
import { UpstreamHead } from "../src/upstream-head.ts";
import { AGENT, LEGACY_POLICY, makeEnv } from "./helpers.ts";

const PIN = "a".repeat(40);
const NEW = "b".repeat(40);
const next = "/api/v1/leases/next";
const claim = "/api/v1/leases/claim";
const main = (sha: string) => Response.json({ ref: "refs/heads/main", object: { type: "commit", sha } });

function fixture(read: ConstructorParameters<typeof UpstreamHead>[0]) {
  const env = makeEnv({ policy: LEGACY_POLICY });
  const guard = new UpstreamHead(read);
  env.ctx.upstreamHead = guard;
  const repo = env.ctx.repo!;
  const template = repo.pins[0]!;
  repo.pins = MAIN_PIN_KEYS.map(key => ({...template, data:{...template.data, key, baseline:repo.baselineCurrent,
    id:"PIN-"+repo.baselineCurrent+"-"+key, repo:"ethereum/lean-sphincs", branch:"main", commit:PIN, spec_commit:PIN}}));
  const pin = repo.pins[0]!;
  const repin = (sha:string) => {
    for (const p of repo.pins) if (p.data.baseline === repo.baselineCurrent) p.data.spec_commit = p.data.commit = sha;
  };
  // Historical baseline pins stay valid evidence but never determine the current head.
  repo.pins.push({ ...pin, data: { ...pin.data, baseline: "R77", commit: NEW } });
  const prepare = (path = next) => guard.prepare("POST", path, env.clock.now().getTime());
  return { env, guard, prepare, pin, repin };
}

it("reads the fixed public main ref once per cache window and rechecks the active import at issuance", async () => {
  const calls: [string, RequestInit][] = [];
  const { env, guard, prepare, pin, repin } = fixture(async (url, init) => {
    calls.push([url,init]);
    return main(PIN);
  });
  await prepare("/api/v1/leases/LSE-001/heartbeat");
  await guard.prepare("GET", next, env.clock.t);
  expect(calls).toHaveLength(0);
  expect(() => guard.assertCurrent(env.ctx)).toThrow("upstream-main-unverified");
  await Promise.all([prepare(),prepare(claim),prepare()]);
  expect(calls).toHaveLength(1);
  expect(calls[0]![0]).toBe("https://api.github.com/repos/ethereum/lean-sphincs/git/ref/heads/main");
  expect(calls[0]![1]).toMatchObject({ method:"GET", redirect:"error", signal:expect.any(AbortSignal) });
  expect(new Headers(calls[0]![1].headers).has("authorization")).toBe(false);
  guard.assertCurrent(env.ctx);
  repin(NEW);
  expect(() => guard.assertCurrent(env.ctx)).toThrow("baseline-does-not-match-upstream-main");
  repin(PIN);
  for (const patch of [{repo:"other/repo"},{spec_commit:NEW},{commit:NEW},{key:"model"},{branch:undefined}]) {
    const original = pin.data;
    pin.data = {...original, ...patch};
    expect(() => guard.assertCurrent(env.ctx)).toThrow("upstream-baseline-unverified");
    pin.data = original;
  }
  env.ctx.repo!.pins.shift();
  expect(() => guard.assertCurrent(env.ctx)).toThrow("upstream-baseline-unverified");
  env.ctx.repo!.pins.unshift(pin);
  env.ctx.repo!.pins.push({ ...pin, data:{ ...pin.data, commit:NEW } });
  expect(() => guard.assertCurrent(env.ctx)).toThrow("upstream-baseline-unverified");
  env.ctx.repo!.pins.pop();
  pin.data.branch = "other";
  expect(() => guard.assertCurrent(env.ctx)).toThrow("upstream-baseline-unverified");
  env.ctx.repo = null;
  expect(() => guard.assertCurrent(env.ctx)).toThrow("upstream-baseline-unverified");
});

it("fails closed on a malformed, unavailable or timed-out ref and never extends a prior match", async () => {
  const results = [
    () => main(PIN), () => Response.json({ref:"refs/tags/main", object:{type:"commit", sha:PIN}}),
    () => main("invalid"), () => new Response(null,{status:503}), () => { throw Error("timeout"); },
    () => main(PIN),
  ];
  const { guard, prepare, env } = fixture(async () => results.shift()!());
  await prepare();
  guard.assertCurrent(env.ctx);
  for (let i=0; i<4; i++) {
    env.clock.advance(120_000);
    expect(() => guard.assertCurrent(env.ctx)).toThrow("upstream-main-unverified");
    await prepare();
    await prepare(claim);
    expect(() => guard.assertCurrent(env.ctx)).toThrow("upstream-main-unverified");
  }
  env.clock.advance(120_000);
  await prepare();
  guard.assertCurrent(env.ctx);
  expect(results).toHaveLength(0);
});

it("pauses new next and named claims on drift, preserving receipts, extensions and retry keys", async () => {
  let upstream = PIN;
  const { env, prepare, repin } = fixture(async () => main(upstream));
  const token = await env.signIn(200, "contributor");
  const capability = { tracks: ["cryptography", "engineering"], tools: ["python"] };
  expect((await env.req("PUT", "/api/v1/me/profile", { token, body:{ capability } })).status).toBe(200);
  const post = async (path:string, key:string, body:object) => {
    await prepare(path);
    return env.req("POST", path, { token, key, body });
  };
  const existing = () => post(claim, "existing-receipt", { agent:AGENT, task:"TASK-000001" });
  const first = await existing();
  expect(first.status).toBe(200);
  const { lease } = await first.json() as { lease:{ id:string } };
  upstream = NEW;
  env.clock.advance(120_000);
  const another = () => post(claim, "retry-this-claim", { agent:AGENT, task:"TASK-000002" });
  for (const response of [await another(), await post(next, "retry-next-task", { agent:AGENT })]) {
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("120");
    expect(await response.json()).toMatchObject({error:"unavailable", reason:"baseline-does-not-match-upstream-main"});
  }
  expect(env.ctx.db.prepare("SELECT COUNT(*) AS n FROM leases").get()).toMatchObject({n:1});
  const replay = await existing();
  expect(replay.headers.get("Idempotent-Replayed")).toBe("true");
  expect(await replay.json()).toMatchObject({lease:{id:lease.id}});
  expect((await post(`/api/v1/leases/${lease.id}/heartbeat`, "heartbeat-still-works", { cursor: 0 })).status).toBe(200);
  expect((await post(`/api/v1/leases/${lease.id}/extend`, "extend-still-works", { seq: 1 })).status).toBe(200);
  upstream = "unverified";
  env.clock.advance(120_000);
  const unavailable = await another();
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toMatchObject({ error: "unavailable", reason: "upstream-main-unverified" });
  upstream = NEW;
  env.clock.advance(120_000);
  repin(NEW);
  expect((await another()).status).toBe(200);
});

it("serves a lone agent on the first status read after each idle interval", async () => {
  let calls = 0;
  const { env } = fixture(async () => {
    calls++;
    return main(PIN);
  });
  // A quiet server sees no other reads between the agent's backoff timers.
  for (const minutes of [0, 5, 10, 20, 30]) {
    env.clock.advance(minutes * 60_000);
    const response = await env.req("GET", "/api/v1/status");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ components: [
      { name: "task-api", state: "ok" }, { name: "leasing", state: "ok" },
    ] });
  }
  expect(calls).toBe(5);
});

it("shares a pending lookup across status and assignment while snapshots stay non-blocking", async () => {
  let complete!: (r: Response) => void;
  let calls = 0;
  const { env, prepare, repin } = fixture(() => {
    calls++;
    return new Promise<Response>(resolve => { complete = resolve; });
  });
  const status = async (path = "/api/v1/status") => {
    const response = await env.req("GET", path);
    expect(response.status).toBe(200);
    const data = await response.json() as { status?: ReturnType<typeof statusObject> } & ReturnType<typeof statusObject>;
    const { mode, components } = data.status ?? data;
    expect(mode).toBe("normal");
    expect(components[0]).toEqual({name:"task-api", state:"ok"});
    return { leasing:components[1], cache:response.headers.get("cache-control") };
  };
  const unknown = {name:"leasing", state:"paused", reason:"upstream-main-unverified"};
  const ok = {name:"leasing", state:"ok"};
  const stale = {name:"leasing", state:"paused", reason:"baseline-does-not-match-upstream-main"};

  expect(await status("/api/v1/snapshot")).toEqual({leasing:unknown, cache:"public, max-age=0"});
  const first = status();
  const second = status("/api/v1/status?x=1");
  const assignment = prepare(claim);
  expect((await status("/api/v1/snapshot")).leasing).toEqual(unknown);
  expect(calls).toBe(1);
  complete(main(PIN));
  await assignment;
  for (const result of await Promise.all([first, second])) {
    expect(result).toEqual({leasing:ok,cache:"public, max-age=15"});
  }
  expect((await status("/api/v1/snapshot")).leasing).toEqual(ok);
  env.clock.advance(118_000);
  expect(await status()).toEqual({leasing:ok,cache:"public, max-age=2"});
  env.clock.advance(1_000);
  expect(await status()).toEqual({leasing:ok,cache:"public, max-age=1"});
  expect(calls).toBe(1);
  env.clock.advance(1_000);
  const expired = status();
  expect((await status("/api/v1/snapshot")).leasing).toEqual(unknown);
  expect(calls).toBe(2);
  complete(main(NEW));
  expect((await expired).leasing).toEqual(stale);
  expect((await status()).leasing).toEqual(stale);
  expect(statusTool(env.ctx).components).toContainEqual(stale);
  repin(NEW);
  expect((await status()).leasing).toEqual(ok);
  expect(calls).toBe(2);
}, 10_000);

it("a failed check stays unavailable for one cache window, including repeated public reads, then recovers", async () => {
  let calls = 0;
  const {env, pin} = fixture(async () => ++calls === 1 ? new Response(null,{status:503}) : main(PIN));
  const leasing = async () => {
    const response = await env.req("GET", "/api/v1/status");
    return (await response.json() as ReturnType<typeof statusObject>).components[1];
  };
  const unknown = {name:"leasing", state:"paused", reason:"upstream-main-unverified"};
  pin.data.branch = "other";
  expect(await leasing()).toEqual({name:"leasing", state:"paused", reason:"upstream-baseline-unverified"});
  expect(calls).toBe(0);
  pin.data.branch = "main";
  for (let i=0; i<12; i++) {
    expect(await leasing()).toEqual(unknown);
    env.clock.advance(10_000);
  }
  expect(calls).toBe(1);
  expect(await leasing()).toEqual({name:"leasing", state:"ok"});
  expect(calls).toBe(2);
  // Inspect mode changes directly, outside the 15-second public response cache.
  setControl(env.ctx,"mode",{ mode:"degraded-no-leases" },"test","u1");
  expect(statusObject(env.ctx).components[1]).toEqual({name:"leasing", state:"degraded"});
  setControl(env.ctx,"pause:global",{},"test","u1");
  expect(statusObject(env.ctx).components[1]).toEqual({name:"leasing", state:"paused"});
});

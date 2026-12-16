// ADR 0019: sign-in result (tier, eligible, tier_source, missing_requirements, recheck_after, next_action),
// eligibility exceptions from governance/exceptions.yaml, and the capability-only profile.
import { describe, expect, it } from "vitest";
import { setControl } from "../src/controls.ts";
import { all } from "../src/db.ts";
import { sweep } from "../src/leases.ts";
import { statusObject } from "../src/snapshot.ts";
import { importRepo } from "../src/tasks.ts";
import { DAY, HOUR } from "../src/util.ts";
import { POLICY, makeEnv, type TestEnv } from "./helpers.ts";

const EXCEPTION_URL = "https://github.com/autoethsearch/autoethsearch.org/issues/new?template=eligibility-exception.yml";

async function poll(env: TestEnv, id: number, login: string, o: { ageDays?: number; contributions?: number } = {}): Promise<Record<string, any>> {
  env.gh.next = env.gh.addUser(id, login, o);
  const s = (await (await env.req("POST", "/api/v1/auth/device/start", { key: null })).json()) as { poll_token: string };
  const r = (await (await env.req("POST", "/api/v1/auth/device/poll", { body: { poll_token: s.poll_token }, key: null })).json()) as Record<string, any>;
  env.gh.next = null;
  return r;
}

const me = async (env: TestEnv, token: string) => (await (await env.req("GET", "/api/v1/me", { token })).json()) as Record<string, any>;
const requireInputs = (env: TestEnv, id: number) => JSON.parse(all<{ tier_inputs: string }>(env.ctx.db, "SELECT tier_inputs FROM people WHERE id = ?", id)[0]!.tier_inputs) as Record<string, unknown>;
const audits = (env: TestEnv, object: string) =>
  all<{ op: string; prior_state: string | null; new_state: string | null }>(env.ctx.db, "SELECT op, prior_state, new_state FROM audit WHERE object = ? AND op LIKE 'person.tier-exception.%' ORDER BY seq", object);

describe("sign-in standing (ADR 0019)", () => {
  it("T0 observer: missing requirements, request-exception next action, same fields on /me", async () => {
    const env = makeEnv();
    const r = await poll(env, 7001, "newbie", { ageDays: 10, contributions: 1 });
    expect(r.status).toBe("ok");
    expect(r).toMatchObject({
      tier: "T0", eligible: false, tier_source: "computed", recheck_after: null,
      next_action: { code: "request-exception", url: EXCEPTION_URL, questions_url: "https://sphincs.review/questions/" },
      person: { login: "newbie" },
    });
    // tiers-3 (owner decision 2026-12-12): only the account age is in force; the contribution rule is never listed.
    expect(r.missing_requirements).toEqual([{ requirement: "account_age_days", current: 10, required: 90 }]);
    const m = await me(env, r.access_token);
    for (const k of ["tier", "eligible", "tier_source", "missing_requirements", "recheck_after", "next_action"]) expect(m[k]).toEqual(r[k]);
    expect(m).not.toHaveProperty("preview_status");
    expect(m).not.toHaveProperty("employers");
    expect(m).not.toHaveProperty("funders");
    expect(m).not.toHaveProperty("sphincs_author_ties");
  });

  it("lists only the unmet requirement", async () => {
    const env = makeEnv();
    const r = await poll(env, 7002, "young", { ageDays: 30, contributions: 12 });
    expect(r.missing_requirements).toEqual([{ requirement: "account_age_days", current: 30, required: 90 }]);
  });

  it("account age is the only gate: an old account with no public contributions is eligible (tiers-3, kept by tiers-5)", async () => {
    const env = makeEnv();
    expect(POLICY.tiers.version).toBe("tiers-5");
    expect(POLICY.tiers.entry_bar).toMatchObject({ account_age_days: 90 });
    const r = await poll(env, 7030, "quiet", { ageDays: 4000, contributions: 0 });
    expect(r).toMatchObject({ tier: "T1", eligible: true, tier_source: "computed", missing_requirements: [] });
    // The counts are still collected and shown, as information.
    expect(requireInputs(env, 7030)).toMatchObject({ account_age_days: 4000, contributions: 0, distinct_months: 0, window_days: 365, entry_bar_met: true });
    const edge = await poll(env, 7031, "edge", { ageDays: 90, contributions: 0 });
    expect(edge).toMatchObject({ tier: "T1", eligible: true });
    const young = await poll(env, 7032, "young2", { ageDays: 89, contributions: 500 });
    expect(young).toMatchObject({ tier: "T0", eligible: false });
    expect(young.missing_requirements).toEqual([{ requirement: "account_age_days", current: 89, required: 90 }]);
  });

  it("requirements absent from the policy are not in force either; ones put back in force gate and are listed", async () => {
    const absent = structuredClone(POLICY);
    absent.tiers.entry_bar = { account_age_days: 90 };
    const env = makeEnv({ policy: absent });
    expect(await poll(env, 7040, "old", { ageDays: 400, contributions: 0 })).toMatchObject({ tier: "T1", missing_requirements: [] });
    const r = await poll(env, 7041, "new", { ageDays: 10, contributions: 0 });
    expect(r.missing_requirements).toEqual([{ requirement: "account_age_days", current: 10, required: 90 }]);

    const strict = structuredClone(POLICY);
    strict.tiers.entry_bar = { account_age_days: 90, min_contributions: 5, min_distinct_months: 2, window_days: [60, 365] };
    const env2 = makeEnv({ policy: strict });
    const s = await poll(env2, 7042, "quiet", { ageDays: 400, contributions: 1 });
    expect(s).toMatchObject({ tier: "T0", eligible: false });
    expect(s.missing_requirements).toEqual([
      { requirement: "min_contributions", current: 1, required: 5 },
      { requirement: "min_distinct_months", current: 1, required: 2 },
    ]);
  });

  it("people held at T0 by the old contribution rule are lifted on the next import, without a new sign-in", async () => {
    const strict = structuredClone(POLICY);
    strict.tiers.entry_bar = { account_age_days: 90, min_contributions: 5, min_distinct_months: 2, window_days: [60, 365] };
    const env = makeEnv({ policy: strict });
    const old = await poll(env, 7050, "decade", { ageDays: 4000, contributions: 1 });
    const young = await poll(env, 7051, "fresh", { ageDays: 80, contributions: 1 });
    expect([old.tier, young.tier]).toEqual(["T0", "T0"]);
    env.ctx.policy = POLICY; // content sync brings tiers-3 (ADR 0031)
    importRepo(env.ctx, "test");
    expect(await me(env, old.access_token)).toMatchObject({ tier: "T1", eligible: true, tier_source: "computed", missing_requirements: [] });
    expect(all<{ reason: string; prior_state: string; new_state: string }>(env.ctx.db, "SELECT reason, prior_state, new_state FROM audit WHERE object = 'u7050' AND op = 'person.tier' ORDER BY seq DESC LIMIT 1"))
      .toEqual([{ reason: "import", prior_state: "T0", new_state: "T1" }]);
    const y = await me(env, young.access_token);
    expect(y).toMatchObject({ tier: "T0", eligible: false });
    expect(y.missing_requirements).toEqual([{ requirement: "account_age_days", current: 80, required: 90 }]);
    // The young account reaches 90 days: the next import lifts it from the stored GitHub creation date.
    env.clock.advance(10 * DAY);
    importRepo(env.ctx, "test");
    expect(requireInputs(env, 7051)).toMatchObject({ account_age_days: 90, entry_bar_met: true });
    expect(all<{ tier: string }>(env.ctx.db, "SELECT tier FROM people WHERE id = 7051")).toEqual([{ tier: "T1" }]);
  });

  it("shows elapsed GitHub age in Settings without advancing the stored tier or using quota", async () => {
    const env = makeEnv();
    const r = await poll(env, 7052, "almost", {ageDays:89});
    const token = r.access_token;
    const read = async () => (await (await env.req("GET","/api/v1/me?assignments=1",{token})).json()) as Record<string,any>;
    expect(r).not.toHaveProperty("account_age");
    expect(await me(env,token)).not.toHaveProperty("account_age");
    expect(await read()).toMatchObject({eligible:false,recheck_after:null,
      account_age:{days:89,required:90,reaches_at:"2026-12-11T00:00:00.000Z"}});
    env.clock.advance(12*HOUR);
    expect(await read()).toMatchObject({eligible:false,recheck_after:null,
      missing_requirements:[{requirement:"account_age_days",current:89,required:90}],
      account_age:{days:90,required:90,reaches_at:"2026-12-11T00:00:00.000Z"}});
    expect(requireInputs(env,7052).account_age_days).toBe(89);
    importRepo(env.ctx,"test");
    expect((await read()).eligible).toBe(true);
    expect(await read()).not.toHaveProperty("account_age");
  });

  it("uses the current policy and omits the age date when the creation time is unavailable", async () => {
    const policy = structuredClone(POLICY);
    policy.tiers.entry_bar = {account_age_days:30};
    const env = makeEnv({policy});
    const {access_token:token} = await poll(env,7053,"almost-ready",{ageDays:29});
    const read = async () => (await (await env.req("GET","/api/v1/me?assignments=1",{token})).json()) as Record<string,any>;
    expect((await read()).account_age).toMatchObject({days:29,required:30});
    env.ctx.db.prepare("UPDATE people SET created_at='invalid' WHERE id=7053").run();
    expect(await read()).not.toHaveProperty("account_age");
  });

  it("recheck_after is the next UTC midnight once today's quota is used", async () => {
    const env = makeEnv();
    const r = await poll(env, 7003, "waiting", { ageDays: 10, contributions: 1 });
    for (let i = 0; i < 9; i++) {
      const result = await env.req("POST", "/api/v1/auth/recheck-tier", { token: r.access_token });
      expect(await result.json()).toMatchObject({ recheck_after: null });
    }
    const rc = (await (await env.req("POST", "/api/v1/auth/recheck-tier", { token: r.access_token })).json()) as Record<string, any>;
    expect(rc).toMatchObject({ tier: "T0", eligible: false, recheck_after: "2026-12-11T00:00:00.000Z" });
    expect((await me(env, r.access_token)).recheck_after).toBe("2026-12-11T00:00:00.000Z");
    env.clock.advance(13 * HOUR);
    expect((await me(env, r.access_token)).recheck_after).toBeNull();
  });

  it("eligible: first-task points at a graph-curation task page without taking a lease", async () => {
    const env = makeEnv();
    const r = await poll(env, 7004, "ready");
    expect(r).toMatchObject({ tier: "T1", eligible: true, tier_source: "computed", missing_requirements: [] });
    expect(r.next_action).toEqual({ code: "first-task", url: "https://sphincs.review/node/TASK-000002/", task: "TASK-000002", kind: "graph-curation" });
    expect(all(env.ctx.db, "SELECT id FROM leases WHERE holder = 7004")).toEqual([]);
    expect(r).not.toHaveProperty("preview_status");
    expect(await me(env, r.access_token)).toMatchObject({ next_action: { code: "first-task" }, preview_status: "suggested" });
  });

  it("eligible with nothing to lease: next-task points at the board", async () => {
    const env = makeEnv();
    env.ctx.db.prepare("UPDATE tasks SET base_state = 'paused'").run();
    const r = await poll(env, 7005, "idle");
    expect(r.next_action).toEqual({ code: "next-task", url: "https://sphincs.review/board/" });
  });

  it("distinguishes no work, profile mismatches and synthetic matches without reserving anything", async () => {
    const env = makeEnv();
    const r = await poll(env, 7006, "preview");
    const db = env.ctx.db;
    db.prepare("UPDATE tasks SET base_state = 'paused'").run();
    const read = () => me(env, r.access_token);
    expect((await read()).preview_status).toBe("no-match");
    db.prepare("UPDATE tasks SET base_state = 'open', tools = ? WHERE id = 'TASK-000002'").run('["Lean"]');
    expect((await read()).preview_status).toBe("preferences");
    db.prepare("UPDATE tasks SET tools = '[]', skill_track = 'formal-methods' WHERE id = 'TASK-000002'").run();
    expect((await read()).preview_status).toBe("preferences");
    db.prepare("UPDATE tasks SET skill_track = 'general', synthetic = 1 WHERE id = 'TASK-000002'").run();
    expect(await read()).toMatchObject({preview_status:"board-only", next_action:{code:"next-task"}});
    env.ctx.policy = { ...env.ctx.policy, leases: { ...env.ctx.policy.leases, refuse_org_admin_claims: true } };
    env.ctx.governance.org_admins = [{ id: 7006, login: "preview", role: "owner", source: "test", date: "2026-12-11" }];
    expect((await read()).preview_status).toBe("restricted");
    expect(all(db, "SELECT id FROM leases WHERE holder = 7006")).toEqual([]);
  });

  it("explains limits, blocking work and a pause without exposing the private obligation", async () => {
    const env = makeEnv();
    const r = await poll(env, 7007, "waiting");
    env.ctx.db.prepare("UPDATE people SET cooldown_until = ? WHERE id = 7007").run("2026-12-11T00:00:00.000Z");
    expect((await me(env, r.access_token)).preview_status).toBe("limit-reached");
    await env.internal("/internal/events", { type: "pr.opened", pr: 85555, author: 7007, checks: "failing" });
    env.clock.advance(25 * HOUR);
    const token = await env.signIn(7007, "waiting");
    const blocked = await me(env, token);
    expect(blocked.preview_status).toBe("attention-required");
    expect(JSON.stringify(blocked)).not.toContain("85555");
    setControl(env.ctx, "pause:global", { paused: true }, "maintenance", "u1");
    expect((await me(env, token)).preview_status).toBe("paused");
  });

  it("pending and expired poll statuses are unchanged", async () => {
    const env = makeEnv();
    const s = (await (await env.req("POST", "/api/v1/auth/device/start", { key: null })).json()) as { poll_token: string };
    expect(await (await env.req("POST", "/api/v1/auth/device/poll", { body: { poll_token: s.poll_token }, key: null })).json()).toEqual({ status: "pending", interval: 5 });
    env.clock.advance(901_000);
    expect(await (await env.req("POST", "/api/v1/auth/device/poll", { body: { poll_token: s.poll_token }, key: null })).json()).toEqual({ status: "expired" });
  });

  it("maintainers report tier_source maintainer", async () => {
    const env = makeEnv();
    const id = env.ctx.governance.maintainers[0]?.id ?? 5;
    if (!env.ctx.governance.maintainers.length) env.ctx.governance.maintainers.push({ id, login: "m", since: "2026-12-01", reason: "r", granted_by: "o" });
    const r = await poll(env, id, "maint", { ageDays: 10, contributions: 0 });
    expect(r).toMatchObject({ eligible: true, tier_source: "maintainer", missing_requirements: [] });
  });
});

describe("eligibility exceptions (governance/exceptions.yaml)", () => {
  const grant = (env: TestEnv, id: number, expires: string) => {
    env.ctx.governance.exceptions = [{ id, login: "excepted", tier: "T1", reason: "known reviewer", issue: 12, granted_by: "0xFredrik", granted_at: "2026-12-01", expires }];
  };

  it("applies at sign-in, shows tier by exception, audits apply and expiry, falls back to the computed tier", async () => {
    const env = makeEnv();
    grant(env, 7010, "2026-12-11");
    const r = await poll(env, 7010, "excepted", { ageDays: 10, contributions: 1 });
    expect(r).toMatchObject({ tier: "T1", eligible: true, tier_source: "exception", missing_requirements: [] });
    expect((await me(env, r.access_token)).exception).toEqual({ tier: "T1", issue: 12, expires: "2026-12-11" });
    expect(audits(env, "u7010")).toEqual([{ op: "person.tier-exception.applied", prior_state: null, new_state: "T1" }]);
    // The public person object (snapshot) says so too.
    const snap = (await (await env.req("GET", "/api/v1/snapshot")).json()) as { people?: { id: number; tier_source?: string; exception?: unknown }[] };
    if (snap.people) expect(snap.people.find((p) => p.id === 7010)).toMatchObject({ tier_source: "exception", exception: { issue: 12 } });

    env.clock.advance(13 * HOUR); // 2026-12-11T01:00Z: expired
    const after = await me(env, r.access_token);
    expect(after).toMatchObject({ tier: "T0", eligible: false, tier_source: "computed", exception: null, next_action: { code: "request-exception" } });
    expect(audits(env, "u7010").map((a) => a.op)).toEqual(["person.tier-exception.applied", "person.tier-exception.expired"]);
    // No repeat entries once settled.
    await me(env, r.access_token);
    expect(audits(env, "u7010")).toHaveLength(2);
  });

  it("applies a newly granted exception on the next request, without a new sign-in", async () => {
    const env = makeEnv();
    const r = await poll(env, 7011, "later", { ageDays: 10, contributions: 1 });
    expect(r.tier).toBe("T0");
    grant(env, 7011, "2027-03-01");
    expect(await me(env, r.access_token)).toMatchObject({ tier: "T1", tier_source: "exception" });
    expect(audits(env, "u7011").map((a) => a.op)).toEqual(["person.tier-exception.applied"]);
  });
});

describe("eligibility exceptions expire without GET /me (review fix)", () => {
  const grant = (env: TestEnv, id: number, expires: string) => {
    env.ctx.governance.exceptions = [{ id, login: "x", tier: "T1", reason: "r", issue: 12, granted_by: "0xFredrik", granted_at: "2026-12-01", expires }];
  };
  const tierOf = (env: TestEnv, id: number) => all<{ tier: string }>(env.ctx.db, "SELECT tier FROM people WHERE id = ?", id)[0]?.tier;

  it("on any authenticated call", async () => {
    const env = makeEnv();
    grant(env, 7020, "2026-12-11");
    const r = await poll(env, 7020, "x", { ageDays: 10, contributions: 1 });
    expect(tierOf(env, 7020)).toBe("T1");
    env.clock.advance(13 * HOUR);
    await env.req("GET", "/api/v1/me/attention", { token: r.access_token });
    expect(tierOf(env, 7020)).toBe("T0");
    expect(audits(env, "u7020").map((a) => a.op)).toEqual(["person.tier-exception.applied", "person.tier-exception.expired"]);
  });

  it("on the timer sweep, for a person who makes no calls", async () => {
    const env = makeEnv();
    grant(env, 7021, "2026-12-11");
    await poll(env, 7021, "x", { ageDays: 10, contributions: 1 });
    env.clock.advance(13 * HOUR);
    sweep(env.ctx);
    expect(tierOf(env, 7021)).toBe("T0");
    sweep(env.ctx);
    expect(audits(env, "u7021").map((a) => a.op)).toEqual(["person.tier-exception.applied", "person.tier-exception.expired"]);
  });
});

describe("capability-only profile", () => {
  it("rejects employer, funder and author-tie fields and stores capability", async () => {
    const env = makeEnv();
    const t = await env.signIn(7020, "prof");
    const bad = await env.req("PUT", "/api/v1/me/profile", { token: t, body: { employers: [], capability: { tracks: [], tools: [] } } });
    expect(bad.status).toBe(400);
    const ok = await env.req("PUT", "/api/v1/me/profile", { token: t, body: { capability: { tracks: ["writing"], tools: [], time_budget_minutes: 60, languages: ["en"] } } });
    expect(await ok.json()).toEqual({ capability: { tracks: ["writing"], tools: [], time_budget_minutes: 60, languages: ["en"] } });
  });

  it("the v4 migration drops the self-declaration columns", () => {
    const env = makeEnv();
    const cols = all<{ name: string }>(env.ctx.db, "PRAGMA table_info(people)").map((c) => c.name);
    for (const c of ["employers", "funders", "author_ties", "profile_declared"]) expect(cols).not.toContain(c);
  });
});

describe("settings assignment summaries", () => {
  it("limits the signed-in view to the owner's nearest 100 deadlines and keeps quota state separate", async () => {
    const env = makeEnv();
    const {access_token:token} = await poll(env, 7701, "summary");
    const now = env.clock.now().getTime();
    const at = (hours:number) => new Date(now + hours * HOUR).toISOString();
    const insert = env.ctx.db.prepare(`INSERT INTO leases
      (id,task,slot,holder,kind,agent,issued_at,last_heartbeat_at,expires_at,hard_deadline,state,last_checkpoint_at,ended_at)
      VALUES (?,?,1,?,'area-review','private marker',?,?,?,?,'active',?,NULL)`);
    for (let i=1;i<=102;i++) {
      const n = String(i).padStart(6,"0");
      insert.run("LSE-"+n,"TASK-"+n,i===102 ? 7702 : 7701,at(-2),at(-1),at(i),at(i===101 ? 0 : 110),at(-1));
    }
    const read = async () => (await (await env.req("GET","/api/v1/me?assignments=1",{token})).json()) as Record<string,any>;
    expect(await me(env, token)).not.toHaveProperty("assignments");
    const result = await read();
    expect(result.counters.active_leases).toBe(101);
    expect(result.assignments.checked_at).toBe(at(0));
    expect(result.assignments.items).toHaveLength(100);
    expect(result.assignments.items[0]).toEqual({id:"LSE-000101",task:"TASK-000101",issued_at:at(-2),
      last_heartbeat_at:at(-1),expires_at:at(101),hard_deadline:at(0)});
    expect(result.assignments.items.at(-1).id).toBe("LSE-000099");
    expect(JSON.stringify(result.assignments)).not.toContain("private marker");
    const end = env.ctx.db.prepare("UPDATE leases SET state=?, ended_at=? WHERE id=?");
    env.ctx.db.prepare("UPDATE leases SET state='released', ended_at=? WHERE holder=7701").run(at(-168));
    end.run("fulfilled",at(0),"LSE-000102");
    end.run("expired",at(1),"LSE-000101");
    expect((await read()).assignments).toEqual({checked_at:at(0),items:[],latest_ended:null});
    end.run("expired",at(-1),"LSE-000101");
    end.run("fulfilled",at(-2),"LSE-000099");
    expect((await read()).assignments.latest_ended).toEqual({id:"LSE-000101",task:"TASK-000101",ended_at:at(-1),state:"expired"});
  });
});

describe("settings open pull requests", () => {
  it("explains personal and repository limits and resumes suggestions below the cutoff", async () => {
    const policy = structuredClone(POLICY);
    policy.dispatch.open_pr_pause_threshold = 200;
    const env = makeEnv({policy});
    const {access_token:token} = await poll(env, 7708, "queue-limit");
    const read = () => me(env, token);
    const personal = (await read()).limits.open_prs;
    const db = env.ctx.db;
    db.prepare("UPDATE tasks SET base_state = 'paused' WHERE id != 'TASK-000002'").run();
    const add = db.prepare("INSERT INTO prs(pr,author,state,updated_at) VALUES (?,?,'open',?)");
    for (let n=1;n<=199;n++) add.run(n,n<=personal ? 7708 : 7709,env.clock.now().toISOString());
    expect((await read()).preview_status).toBe("account-busy");
    db.prepare("UPDATE prs SET author = 7709 WHERE pr = 1").run();
    expect((await read()).preview_status).toBe("suggested");
    add.run(200,7709,env.clock.now().toISOString());
    expect(statusObject(env.ctx).repo).toMatchObject({open_prs:200,open_pr_pause_threshold:200});
    expect((await read()).preview_status).toBe("repository-busy");
    db.prepare("UPDATE prs SET state = 'closed' WHERE pr = 200").run();
    expect((await read()).preview_status).toBe("suggested");
    expect(all(db,"SELECT id FROM leases")).toEqual([]);
  });

  it("finds the authenticated author's old requests beyond a busy public queue and prioritizes failures", async () => {
    const env = makeEnv();
    const {access_token:token} = await poll(env, 7703, "pull-owner");
    const now = env.clock.now().getTime();
    const at = (hours:number) => new Date(now - hours*HOUR).toISOString();
    const insert = env.ctx.db.prepare(`INSERT INTO prs(pr,author,state,updated_at,failing_since,lease)
      VALUES (?,?,?,?,?,'private marker')`);
    for (let n=1;n<=101;n++) insert.run(n,7703,"open",at(102-n),n<=2 ? at(110-n) : null);
    for (let n=102;n<=302;n++) insert.run(n,7704,"open",at(0),at(120));
    insert.run(303,7703,"merged",at(0),null);
    insert.run(304,7703,"closed",at(0),null);
    expect(await me(env, token)).not.toHaveProperty("open_pulls");
    const read = async () => (await (await env.req("GET","/api/v1/me?assignments=1",{token})).json()) as Record<string,any>;
    const {open_pulls:pulls} = await read();
    expect(pulls.checked_at).toBe(at(0));
    expect(pulls.total).toBe(101);
    expect(pulls.items).toHaveLength(100);
    expect(pulls.items.slice(0,3)).toEqual([
      {pr:1,updated_at:at(101),failing_since:at(109)},
      {pr:2,updated_at:at(100),failing_since:at(108)},
      {pr:101,updated_at:at(1),failing_since:null},
    ]);
    expect(pulls.items.at(-1).pr).toBe(4);
    expect(JSON.stringify(pulls)).not.toContain("private marker");
    env.ctx.db.prepare("UPDATE prs SET state='closed' WHERE author=7703").run();
    expect((await read()).open_pulls).toEqual({checked_at:at(0),total:0,items:[]});
  });
});

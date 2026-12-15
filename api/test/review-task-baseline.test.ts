// A synthetic review task carries its subject's baseline and pins, and an open one follows the subject when a
// baseline-update moves it (issue 948: an object-review task leased at R0 while its subject was pinned at R1).
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRepo, type CommonFrontMatter, type RecordFile, type RepoContent } from "@sphincs/checker";
import { allAudit, appendAudit } from "../src/audit.ts";
import { get, openDb, run, tx } from "../src/db.ts";
import { makeCtx } from "../src/context.ts";
import { callTool } from "../src/mcp/tools.ts";
import { rebuildFromAudit } from "../src/snapshot.ts";
import { issueLease, parseAgent } from "../src/leases.ts";
import { FOCUS_ASK, QUESTION_ASK, storeAsk } from "../src/implementers.ts";
import { personRow } from "../src/people.ts";
import { publicBoard } from "../src/board.ts";
import { ANSWER_REVERTED, ensureSynthetic, importRepo, taskRow } from "../src/tasks.ts";
import { AGENT, FIXTURE, MIN, REAL_ROOT, makeEnv } from "./helpers.ts";

const CONTENT = resolve(REAL_ROOT, "tests", "fixtures", "content");
const A = 7001;

const pin = (id: string) => ({ pin: id, path: "SPHINCS.md", blob: "1".repeat(40), lines: "1-2" });
const node = (baseline: string, pins: string[]): RecordFile<CommonFrontMatter> => ({
  path: "graph/spec/SPC-b948.md", body: "",
  data: { id: "SPC-b948", type: "spec-section", title: "t", summary: "s", authors: [A], agent: AGENT, created: "2026-12-10", updated: "2026-12-11", license: "MIT", links: [], baseline, pins: pins.map(pin) } as unknown as CommonFrontMatter,
});
const base = loadRepo(CONTENT);
const withNode = (n: RecordFile<CommonFrontMatter>): RepoContent => ({ ...base, baselineCurrent: n.data.baseline ?? base.baselineCurrent, nodes: [...base.nodes, n] });

type Row = { id: string; baseline: string; pins: string; base_state: string };
const taskOf = (env: ReturnType<typeof makeEnv>) => get<Row>(env.ctx.db, "SELECT id, baseline, pins, base_state FROM tasks WHERE synthetic = 1 AND kind = 'object-review' AND subject = 'SPC-b948'");

describe("review task baseline and pins", () => {
  it("are the subject's at synthesis", () => {
    const env = makeEnv({ root: CONTENT });
    importRepo(env.ctx, "r1", "system:import", withNode(node("R1", ["PIN-R1-spec"])));
    expect(taskOf(env)).toMatchObject({ baseline: "R1", pins: JSON.stringify(["PIN-R1-spec"]), base_state: "open" });
  });

  it("follow the subject when it moves to a new baseline, once, with an audit entry", async () => {
    const env = makeEnv({ root: CONTENT });
    importRepo(env.ctx, "r1", "system:import", withNode(node("R0", [])));
    const before = taskOf(env)!;
    expect(before).toMatchObject({ baseline: "R0", pins: "[]" });
    importRepo(env.ctx, "r2", "system:import", withNode(node("R1", ["PIN-R1-spec"])));
    expect(taskOf(env)).toMatchObject({ id: before.id, baseline: "R1", pins: JSON.stringify(["PIN-R1-spec"]), base_state: "open" });
    const pub = (await (await env.req("GET", `/api/v1/tasks/${before.id}`)).json()) as { baseline: string };
    expect(pub.baseline).toBe("R1");
    importRepo(env.ctx, "r3", "system:import", withNode(node("R1", ["PIN-R1-spec"])));
    const audits = allAudit(env.ctx.db).filter((a) => a.op === "task.rebaseline" && a.object === before.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.data).toMatchObject({ baseline: "R1", pins: ["PIN-R1-spec"], prior: { baseline: "R0", pins: [] } });
  });

  it("a done task keeps the baseline it was reviewed at; a spec without pins leaves pins alone", () => {
    const env = makeEnv({ root: CONTENT });
    importRepo(env.ctx, "r1", "system:import", withNode(node("R1", ["PIN-R1-spec"])));
    const t = taskOf(env)!;
    const spec = { kind: "object-review", subject: "SPC-b948", round: 1, title: "x", slots: 3, badgeSlots: 0, minTier: "T1" as const, track: "general", authors: [A], severity: null, targets: ["SPC-b948"] };
    ensureSynthetic(env.ctx, { ...spec, baseline: "R2" }, "r2", "test");
    expect(taskOf(env)).toMatchObject({ baseline: "R2", pins: JSON.stringify(["PIN-R1-spec"]) });
    run(env.ctx.db, "UPDATE tasks SET base_state = 'done' WHERE id = ?", t.id);
    ensureSynthetic(env.ctx, { ...spec, baseline: "R3", pins: [] }, "r3", "test");
    expect(taskOf(env)).toMatchObject({ baseline: "R2", pins: JSON.stringify(["PIN-R1-spec"]), base_state: "done" });
  });
});

it("preserves previous graph leases and seed receipts without filling the new baseline's slots", async () => {
  const env = makeEnv();
  const repo = loadRepo(FIXTURE);
  const old = node("R0", ["PIN-R0-spec"]);
  const before = { ...repo, nodes: [old] };
  importRepo(env.ctx, "old", "system:import", before);
  const graph = taskOf(env)!;
  const reviewer = await env.signIn(7101, "reviewer");
  const writer = await env.signIn(7102, "writer");
  const claim = (task: string) => env.req("POST", "/api/v1/leases/claim", { token: writer, body: { task, agent: AGENT } });
  const first = await (await claim("TASK-000002")).json() as { lease: { id: string } };
  expect((await env.internal("/internal/events", { type: "pr.opened", pr: 91, author: 7102, lease: first.lease.id })).status).toBe(200);
  const submit = () => env.req("POST", `/api/v1/leases/${first.lease.id}/submissions`, { token: writer, body: { pr: 91, closing: true } });
  const receipt = await (await submit()).json() as { receipt_time: string };
  expect(receipt).toMatchObject({ state: "fulfilled" });
  env.clock.advance(16 * MIN);
  const lease = issueLease(env.ctx, personRow(env.ctx, 7101)!, taskRow(env.ctx, graph.id)!, parseAgent(AGENT), "lease");
  const replacement = node("R2", ["PIN-R2-spec"]);
  replacement.data.id = "SPC-b948-r2";
  const seed = structuredClone(repo.tasks.find(t => t.data.id === "TASK-000002")!);
  seed.data.id = "TASK-000202";
  seed.data.baseline = "R2";
  seed.data.pins = [pin("PIN-R2-spec")];
  const freshPin = structuredClone(repo.pins[0]!);
  freshPin.data.id = "PIN-R2-spec";
  freshPin.data.baseline = "R2";
  const current = { ...repo, baselineCurrent: "R2", nodes: [old, replacement], pins: [...repo.pins, freshPin], tasks: [...repo.tasks, seed] };
  importRepo(env.ctx, "new", "system:import", current);
  importRepo(env.ctx, "repeat", "system:import", current);
  expect(taskOf(env)).toEqual({ ...graph, base_state:"stale-baseline" });
  expect(allAudit(env.ctx.db).filter(e => e.object === graph.id && e.op === "task.state")).toHaveLength(1);
  expect(taskRow(env.ctx,"unsolicited-finding")?.baseline).toBe("R2");
  expect(get(env.ctx.db, "SELECT baseline,base_state FROM tasks WHERE subject = 'FND-000001'")).toEqual({baseline:"R0",base_state:"open"});
  env.clock.advance(6 * MIN);
  const heartbeat = await env.req("POST", `/api/v1/leases/${lease.id}/heartbeat`, { token:reviewer, body:{} });
  expect(await heartbeat.json()).toMatchObject({signal:"baseline-updated-finish-or-release"});
  const board = publicBoard(env.ctx);
  expect(board.tasks.find(t => t.id === graph.id)).toMatchObject({state:"stale-baseline",active:1});
  expect(board.tasks.find(t => t.id === "TASK-000002")).toMatchObject({state:"stale-baseline",fulfilled:1});
  expect(board.tasks.find(t => t.id === seed.data.id)).toMatchObject({state:"open",fulfilled:0});
  expect(board.assignment_slots.map(([id]) => id)).not.toContain(graph.id);
  const search = JSON.parse(callTool(env.ctx, "search", {query:"TASK-000002", kinds:["task"]}));
  expect(search.results[0]).toMatchObject({id:"TASK-000002", baseline:"R0", state:"stale-baseline"});
  expect(JSON.parse(callTool(env.ctx, "context_pack", {target:"TASK-000002"}))).toMatchObject({
    current_baseline:"R2", open_tasks:{total:0},
  });
  const fresh = JSON.parse(callTool(env.ctx, "list_tasks", {baseline:"R2"}));
  expect(fresh.tasks).toContainEqual(expect.objectContaining({id:seed.data.id, baseline:"R2", state:"open"}));
  expect(await (await submit()).json()).toMatchObject({receipt_time:receipt.receipt_time});
  expect(await (await claim(seed.data.id)).json()).toMatchObject({task:{id:seed.data.id,baseline:"R2",pins:["PIN-R2-spec"]}});
});

function ask(env: ReturnType<typeof makeEnv>, kind: typeof QUESTION_ASK) {
  return tx(env.ctx.db, () => storeAsk(env.ctx, kind, A,
    { title: "Check the spec", question: "Which version is current?", targets: [], subject: "general" }, true, "ask").task!);
}

it("archives standalone questions and focus tasks without moving their leases to the next revision", async () => {
  const env = makeEnv();
  const writer = await env.signIn(7102, "writer");
  const other = await env.signIn(7103, "other");
  const question = ask(env, QUESTION_ASK);
  const focus = ask(env, FOCUS_ASK);
  const claim = (token: string, task: string, key?: string) =>
    env.req("POST", "/api/v1/leases/claim", { token, body: { task, agent: AGENT }, key });
  env.clock.advance(16 * MIN);
  const first = await (await claim(writer, question, "first-claim")).json() as { lease: { id: string } };
  expect(first).toMatchObject({ task: { id: question, baseline: "R0" } });
  const current = { ...loadRepo(FIXTURE), baselineCurrent: "R2" };
  importRepo(env.ctx, "new", "system:import", current);
  const fresh = [ask(env, QUESTION_ASK), ask(env, FOCUS_ASK)];
  importRepo(env.ctx, "repeat", "system:import", current);
  env.clock.advance(16 * MIN);
  const board = publicBoard(env.ctx);
  for (const id of [question, focus]) {
    expect(taskRow(env.ctx, id)).toMatchObject({ baseline: "R0", base_state: "stale-baseline" });
    expect(allAudit(env.ctx.db).filter(e => e.object === id && e.op === "task.state")).toHaveLength(1);
    expect(board.assignment_slots.map(([task]) => task)).not.toContain(id);
    expect(await (await claim(other, id)).json()).toMatchObject({ error: "task-not-open" });
  }
  for (const id of fresh) expect(taskRow(env.ctx, id)).toMatchObject({ baseline: "R2", base_state: "open" });
  expect(await (await claim(writer, question, "first-claim")).json()).toEqual(first);
  const heartbeat = await env.req("POST", `/api/v1/leases/${first.lease.id}/heartbeat`, { token: writer, body: {} });
  expect(await heartbeat.json()).toMatchObject({ signal: "baseline-updated-finish-or-release" });
});

it("replays former graph IDs without reopening archived seed tasks", () => {
  const root = mkdtempSync(resolve(tmpdir(), "baseline-replay-"));
  const env = makeEnv({ root: CONTENT });
  const db = openDb(":memory:");
  try {
    cpSync(CONTENT, root, {recursive:true});
    writeFileSync(resolve(root, "baseline/CURRENT"), "R2\n");
    const question = ask(env, QUESTION_ASK);
    const graph = get<{id:string; subject:string}>(env.ctx.db,
      "SELECT id, subject FROM tasks WHERE synthetic = 1 AND kind = 'object-review' AND baseline = 'R0' AND subject LIKE 'SPC-%' LIMIT 1")!;
    appendAudit(env.ctx.db, { at:env.clock.now().toISOString(), actor:"system:import", request_id:"historical",
      op:"task.state", object:"TASK-000001", prior_state:"done", new_state:"open", reason:ANSWER_REVERTED });
    const ctx = makeCtx({ ...env.ctx, db, repoRoot:root });
    rebuildFromAudit(ctx, allAudit(env.ctx.db));
    expect(taskRow(ctx, question)).toMatchObject({ baseline: "R0", base_state: "stale-baseline" });
    expect(taskRow(ctx, graph.id)).toMatchObject({ baseline:"R0", subject:graph.subject, base_state:"stale-baseline" });
    expect(taskRow(ctx, "TASK-000001")).toMatchObject({ baseline:"R0", base_state:"stale-baseline" });
  } finally {
    db.close();
    env.ctx.db.close();
    rmSync(root, {recursive:true, force:true});
  }
});

it.each([true, false])("holds legacy focus tasks during replay with archive event = %s", (archive) => {
  const env = makeEnv();
  const db = openDb(":memory:");
  const legacy = openDb(":memory:");
  try {
    const focus = ask(env, FOCUS_ASK);
    if (archive) importRepo(env.ctx, "new", "system:import", { ...loadRepo(FIXTURE), baselineCurrent: "R2" });
    for (const entry of allAudit(env.ctx.db)) {
      if (entry.op === "task.synthesize" && entry.object === focus) delete entry.data?.baseline;
      appendAudit(legacy, entry);
    }
    const ctx = makeCtx({ ...env.ctx, db, repoRoot: REAL_ROOT });
    rebuildFromAudit(ctx, allAudit(legacy));
    expect(taskRow(ctx, focus)).toMatchObject({ baseline: archive ? "R0" : "unknown", base_state: "stale-baseline" });
  } finally {
    db.close();
    legacy.close();
    env.ctx.db.close();
  }
});

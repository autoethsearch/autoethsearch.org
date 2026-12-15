// Exercise the four R1 coverage questions on a local copy with two simulated successors.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { loadRepo } from "@sphincs/checker";
import { allAudit } from "../src/audit.ts";
import { makeCtx } from "../src/context.ts";
import { all, openDb } from "../src/db.ts";
import { eligibleFor } from "../src/leases.ts";
import { callTool } from "../src/mcp/tools.ts";
import { buildSnapshot, rebuildFromAudit } from "../src/snapshot.ts";
import { importRepo, slotCounts, type TaskRow } from "../src/tasks.ts";
import { AGENT, MIN, REAL_ROOT, makeEnv } from "./helpers.ts";

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "follow-up-baseline-"));
  roots.push(root);
  function put(path: string, text: string) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const read = (file: string) => readFileSync(join(REAL_ROOT, file), "utf8");
  for (const id of [4, 5, 6, 7]) {
    const path = "findings/coverage/COV-LSE-00000" + id + ".md";
    put(path, read(path));
  }
  function advance(version: number) {
    const baseline = "R" + version;
    const suffix = version === 1 ? "" : "-r" + version;
    for (const key of ["spec", "evm", "tooling", "model"]) {
      const pin = "baseline/R1/PIN-R1-" + key + ".md";
      put(pin.replaceAll("R1", baseline), read(pin).replaceAll("R1", baseline));
    }
    for (const path of ["code/COD-gas", "code/COD-checks", "spec/SPC-profiles", "spec/SPC-overview"]) {
      put("graph/" + path + suffix + ".md", read("graph/" + path + ".md")
        .replaceAll("R1", baseline).replace(/^id: (.*)$/m, "$&" + suffix));
    }
    put("baseline/CURRENT", baseline + "\n");
  }
  advance(1);
  const env = makeEnv({ root });
  const rows = () => all<TaskRow>(env.ctx.db, "SELECT * FROM tasks WHERE subject LIKE 'LEAD-auto-%' ORDER BY baseline, subject");
  return { ...env, root, advance, rows };
}

it("preserves question identity, eligibility and independent assignment history through R2, R3 and replay", async () => {
  const { ctx, root, advance, rows, clock, signIn, req, internal } = fixture();
  const old = rows();
  expect(old.map(t => JSON.parse(t.targets))).toEqual([["COD-gas"], ["SPC-profiles"], ["COD-checks", "COD-gas"], ["SPC-overview"]]);
  const token = await signIn(9100101, "other");
  const claim = async (task: string) => (await req("POST", "/api/v1/leases/claim", { token, body: { task, agent: AGENT } })).json() as Promise<{lease:{id:string}}>;
  clock.advance(16 * MIN);
  const first = await claim(old[0]!.id);
  const second = await claim(old[1]!.id);
  expect((await internal("/internal/events", { type: "pr.opened", pr: 101, author: 9100101, lease: second.lease.id })).status).toBe(200);
  expect(await (await req("POST", "/api/v1/leases/" + second.lease.id + "/submissions", {
    token, body: { pr: 101, closing: true },
  })).json()).toMatchObject({ state: "fulfilled" });
  for (const version of [2, 3]) {
    advance(version);
    const baseline = "R" + version;
    importRepo(ctx, "update");
    importRepo(ctx, "again");
    clock.advance(16 * MIN);
    const tasks = rows();
    const current = tasks.filter(t => t.baseline === baseline);
    expect(current.map(t => t.subject)).toEqual(old.map(t => t.subject));
    expect(tasks).toHaveLength(4 * version);
    expect(tasks.filter(t => t.base_state === "open")).toEqual(current);
    expect(tasks.filter(t => t.base_state === "stale-baseline")).toHaveLength(4 * (version - 1));
    expect(tasks.slice(0, 4)).toEqual(old.map(t => ({ ...t, base_state: "stale-baseline" })));
    expect(slotCounts(ctx, old[0]!.id)).toEqual({ active: 1, fulfilled: 0 });
    expect(slotCounts(ctx, old[1]!.id)).toEqual({ active: 0, fulfilled: 1 });
    const snap = buildSnapshot(ctx);
    for (const [i, task] of current.entries()) {
      const original = old[i]!;
      const targets = JSON.parse(original.targets).map((id: string) => id + "-r" + version);
      expect(task).toMatchObject({ kind: "lead-research", subject: original.subject, subject_authors: original.subject_authors,
        min_tier: original.min_tier, targets: JSON.stringify(targets) });
      expect(task.pins).toContain("PIN-" + baseline + "-");
      expect(slotCounts(ctx, task.id)).toEqual({ active: 0, fulfilled: 0 });
      const author = { id: JSON.parse(task.subject_authors)[0], tier: "T1" } as never;
      expect(eligibleFor(ctx, author, task, { tracks: [], tools: [] }, { probation: false, conflicted: false }))
        .toEqual({ ok: false, reason: "independence:own-question" });
      expect(snap.tasks.find(t => t.id === task.id)).toMatchObject({ follow_up: { subject: original.subject, baseline, targets } });
      expect(snap.follow_ups?.find(f => f.id === task.subject)?.targets).toEqual(JSON.parse(original.targets));
      const mcp = JSON.parse(callTool(ctx, "list_follow_ups", { target: targets[0] }));
      expect(mcp.items).toContainEqual(expect.objectContaining({ id: task.subject, targets, baseline,
        facts: expect.objectContaining({ task: expect.objectContaining({ id: task.id, state: "open" }) }) }));
    }
    if (version === 2) {
      expect(await claim(current[0]!.id)).toMatchObject({
        task: { baseline, targets: ["COD-gas-r2"], pins: ["PIN-R2-evm"] },
        subject: { question: { id: current[0]!.subject, source: { baseline: "R1" } } },
      });
      expect(await (await req("POST", "/api/v1/leases/" + first.lease.id + "/heartbeat", { token, body: {} })).json())
        .toMatchObject({ signal: "baseline-updated-finish-or-release" });
    }
  }
  const db = openDb(":memory:");
  try {
    const replay = makeCtx({ ...ctx, db, repoRoot: root });
    rebuildFromAudit(replay, allAudit(ctx.db));
    const query = "SELECT id, subject, baseline, targets, pins, base_state FROM tasks WHERE subject LIKE 'LEAD-auto-%' ORDER BY id";
    expect(all(db, query)).toEqual(all(ctx.db, query));
    for (const t of rows()) expect(slotCounts(replay, t.id)).toEqual(slotCounts(ctx, t.id));
  } finally {
    db.close();
    ctx.db.close();
  }
});

it("does not copy an answered question or one with a missing target or a missing current pin", () => {
  const { ctx, root, advance, rows } = fixture();
  const old = rows();
  advance(2);
  const next = loadRepo(root);
  next.coverage = next.coverage.map((record, i) => i ? record : { ...record, data: { ...record.data, task: old[0]!.id } });
  next.nodes = next.nodes.filter(node => node.data.id !== "COD-checks-r2");
  next.pins = next.pins.filter(pin => !["PIN-R2-spec", "PIN-R2-model"].includes(pin.data.id));
  importRepo(ctx, "partial", "system:import", next);
  expect(rows()).toEqual(old.map(t => ({ ...t, base_state: "stale-baseline" })));
  ctx.db.close();
});

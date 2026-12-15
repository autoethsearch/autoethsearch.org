import { expect, it } from "vitest";
import type { GraveyardFrontMatter } from "@sphincs/checker";
import { run } from "../src/db.ts";
import { researchHistory } from "../src/research-history.ts";
import { taskRow } from "../src/tasks.ts";
import { AGENT, makeEnv } from "./helpers.ts";

const task = "TASK-000001";

it("starts from recent task notes, keeps heartbeat pagination and shows pinned evidence", async () => {
  const { ctx, signIn, req } = makeEnv();
  const token = await signIn(9031, "other");
  const add = (n: number) => run(ctx.db,
    "INSERT INTO notes (task,lease,author,type,content,at) VALUES (?,'LSE-789123',9012,'progress',?,?)",
    task, "Checked " + n, ctx.now().toISOString());
  for (let i=1;i<=115;i++) add(i);
  const packet = await (await req("POST", "/api/v1/leases/claim", {
    token, body: { task, agent: AGENT, profile: { tracks: ["cryptography"], tools: [] } },
  })).json() as { boundary: string; lease: {id:string}; notes: {seq:number}[]; heartbeat: {cursor:number} };
  expect(packet.notes.map(n => n.seq)).toEqual([108,109,110,111,112,113,114,115]);
  expect(packet).toMatchObject({
    heartbeat: { cursor: 115 },
    history: {
      revisions: [{ pin: "PIN-R0-spec", commit: "0000000000000000000000000000000000000001" }],
      prior_records: [{ id: "FND-000001", summary: { _untrusted: true, boundary: packet.boundary, author_id: 9001 } }],
    },
  });
  add(116);
  const beat = async (cursor: number) => (await req("POST", "/api/v1/leases/" + packet.lease.id + "/heartbeat", {
    token, body: { seq: 1, cursor },
  })).json();
  expect(await beat(packet.heartbeat.cursor)).toMatchObject({ cursor: 116, notes: [{ seq: 116 }] });
  expect(await beat(0)).toMatchObject({ cursor: 100 });
});

it("limits untrusted excerpts and excludes old, redacted and unrelated evidence", () => {
  const {ctx} = makeEnv();
  const t = taskRow(ctx, task)!;
  const repo = ctx.repo!;
  for (let n=1;n<=8;n++) {
    const id = "GRV-00000" + n;
    repo.graveyard.push({ path: "graveyard/" + id + ".md", body: "", data: {
      id, subject: n === 8 ? "TASK-000101" : task, baseline: n === 7 ? "R1" : t.baseline, created: "2026-12-10",
      summary: "Limits", authors: [9066], what_was_tried: "📜".repeat(900), where_it_broke: "Unknown assumption.",
    } as GraveyardFrontMatter });
  }
  run(ctx.db, "INSERT INTO intake VALUES ('FND-000001',1,'','','','','','',1,'','','redacted',NULL)");
  const history = researchHistory(ctx, t, "boundary")!;
  expect(history.older_records).toBe(1);
  expect(history.prior_records.map(r => r.id)).toEqual([6,5,4,3,2].map(n => "GRV-00000" + n));
  expect(history.prior_records[0]).toMatchObject({
    what_was_tried: { _untrusted: true, author_id: 9066, content: expect.stringContaining("📜".repeat(400) + "…") },
    where_it_broke: { _untrusted: true, boundary: "boundary", content: expect.stringContaining("Unknown assumption.") },
  });
});

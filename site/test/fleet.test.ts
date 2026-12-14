import { expect, it } from "vitest";
import { fleet, submissions } from "../src/lib/fleet.ts";
const repo = "https://github.com/leansphincs/sphincs.review";
const now = Date.parse("2026-12-14T01:00Z");
const base = { state: "active", holder: 20, holder_login: "Alice", task: "TASK-000001",
  issued_at: "2026-12-14T00:00Z", expires_at: "2026-12-14T02:00Z", hard_deadline: "2026-12-14T04:00Z",
  notes: [], submissions: [repo + "/pull/1"] } as const;
const lease = { ...base, notes: [], submissions: [...base.submissions] };
it("distinguishes accounts from assignments and omits ended or overdue leases", () => {
  const view = fleet([lease, { ...lease, task: "TASK-000002" }, { ...lease, holder: 21, state: "released" },
    { ...lease, holder: 22, hard_deadline: new Date(now).toISOString() }], now);
  expect(view.active).toHaveLength(2);
  expect(view.accounts).toBe(1);
  expect(view.recent).toEqual([20,21,22]);
});
it("only shows bounded public note excerpts", () => {
  const note = { type: "progress", content: "a".repeat(900), at: base.issued_at };
  const notes = fleet([{...lease, notes: [note, {...note,type:"private"}]}], now).notes;
  expect(notes).toHaveLength(1);
  expect(notes[0]!.text.length).toBe(500);
});
it("matches only open non-draft queue entries with the exact receipt and author", () => {
  const p = {number:1,owner:"alice",updated:base.issued_at,draft:false,failed:false,blocked:false,pending:true};
  expect(submissions([lease], null, now, repo)).toBeNull();
  expect(submissions([lease], [p,{...p,number:2},{...p,draft:true},{...p,owner:"Bob"}], now, repo)).toHaveLength(1);
  expect(submissions([lease], [p], now, repo + "-fork")).toEqual([]);
});

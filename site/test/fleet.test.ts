import { expect, it } from "vitest";
import { queueItems } from "../src/lib/readiness.ts";
import { fleet, participationHistory, matchSubmissions } from "../src/lib/fleet.ts";
const repo = "https://github.com/autoethsearch/autoethsearch.org";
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
  expect(matchSubmissions([lease], queueItems([p,{...p,number:2},{...p,draft:true},{...p,owner:"Bob"}], now)!, repo)).toHaveLength(1);
  expect(matchSubmissions([lease], queueItems([p], now)!, repo + "-fork")).toEqual([]);
});

it("measures first known participation once per account and excludes future or invalid times", () => {
  const earlier = { ...lease, issued_at:"2026-12-10T01:00Z" };
  const history = participationHistory([lease,earlier,{...lease,holder:21,issued_at:new Date(now).toISOString()},
    {...lease,holder:22,issued_at:"invalid"},{...lease,holder:23,issued_at:"2026-12-14T01:01Z"}],now);
  expect(history.total).toBe(2);
  expect(history.latest.map(l=>l.holder)).toEqual([21,20]);
  expect(history.latest[1]).toEqual(earlier);
  expect(history.hours).toHaveLength(24);
  expect(history.hours.slice(-2).map(h=>h.starts)).toEqual([1,1]);
  expect(history.hours.reduce((s,h)=>s+h.starts,0)).toEqual(2);
});

it("matches a receipt once and withholds credit for ambiguous account IDs", () => {
  const pulls = queueItems([{number:1,owner:"alice",updated:base.issued_at,draft:false,failed:false,blocked:false,pending:true}],now)!;
  const other = {...lease,holder:21,holder_login:"Bob"};
  expect(matchSubmissions([lease,lease,other],pulls,repo).map(p=>p.holder)).toEqual([20]);
  expect(matchSubmissions([lease,{...other,holder_login:"alice"}],pulls,repo)).toEqual([]);
});

it("retains account credit but skips task attribution for a reused receipt", () => {
  const pulls = queueItems([{number:1,owner:"alice",updated:base.issued_at,draft:false,failed:false,blocked:false,pending:true}],now)!;
  const other = {...lease,task:"TASK-000002"};
  expect(matchSubmissions([lease,lease],pulls,repo)[0]).toMatchObject({holder:20,task:lease.task});
  expect(matchSubmissions([lease,other,lease],pulls,repo)[0]).toMatchObject({holder:20,task:null});
});

it("counts distinct hourly and window accounts and links to the newest valid start per hour", () => {
  const starts = [
    {...lease,id:"LSE-000004",issued_at:"2026-12-13T01:59:59Z"},
    {...lease,id:"LSE-000005",issued_at:"2026-12-13T02:00:00Z"},
    {...lease,id:"LSE-000006",issued_at:"2026-12-14T01:00:01Z"},
    {...lease,id:"LSE-000007"},
    {...lease,id:"LSE-000008",holder:21,issued_at:"2026-12-14T00:01Z"},
    {...lease,id:"LSE-000009",issued_at:"2026-12-14T00:01Z"},
    {...lease,id:"LSE-000010",holder:22,issued_at:"2026-12-14T01:00Z"},
  ];
  const history = participationHistory([...starts,...starts],now);
  expect(history.hourlyAccounts).toBe(3);
  expect(history.hours[0]).toMatchObject({starts:1,accounts:1,newest:"LSE-000005"});
  expect(history.hours[22]).toMatchObject({starts:3,accounts:2,newest:"LSE-000009"});
  expect(history.hours[23]).toMatchObject({starts:1,accounts:1,newest:"LSE-000010"});
  expect(history.hours.reduce((n,h)=>n+h.starts,0)).toBe(5);
  expect(history.hours[1]).toMatchObject({starts:0,accounts:0,newest:undefined});
});

it("keeps a shared receipt on its task without choosing between two starts", () => {
  const pulls = queueItems([{number:1,owner:"alice",updated:base.issued_at,draft:false,failed:false,blocked:false,pending:true}],now)!;
  const start = {...lease,id:"LSE-1"};
  expect(matchSubmissions([start],pulls,repo)[0]?.lease).toBe("LSE-1");
  expect(matchSubmissions([start,{...lease,id:"LSE-2"},start],pulls,repo)[0])
    .toMatchObject({holder:20,task:lease.task,lease:null});
});

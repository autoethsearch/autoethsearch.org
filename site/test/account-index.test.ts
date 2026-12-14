import { expect, it } from "vitest";
import { publishedList, accountActivity, ledgerAt, byAccount, earliestAuthored, recordParticipants } from "../src/lib/account-index.ts";
import { deadline } from "../src/lib/fleet.ts";

const now = Date.parse("2026-12-10T12:00Z");
const iso = (offset: number) => new Date(now + offset).toISOString();
const lease = { holder:1, state:"active" as const, issued_at:iso(0), expires_at:iso(60000), hard_deadline:iso(30000) };

it("keeps historical notes separate from work still active at publication", () => {
  const view = accountActivity([
    lease, {...lease, expires_at:iso(0)}, {...lease, hard_deadline:iso(0)},
    {...lease, state:"fulfilled"}, {...lease, issued_at:iso(1)}, {...lease, hard_deadline:"invalid"},
  ], [], now);
  expect(view.active).toEqual([lease]);
  expect(view.activeByHolder.get(1)).toEqual([lease]);
  expect(view.history.get(1)).toHaveLength(6);
  expect(deadline(lease)).toBe(now + 30000);
  expect(deadline({...lease,expires_at:iso(1000)})).toBe(now + 1000);
});

it("credits each coauthor once and keeps records in source order", () => {
  const rows = [[1,2,1],[2,1],[]];
  const index = byAccount(rows,row => row);
  expect(index.size).toBe(2);
  expect(index.get(1)).toEqual(rows.slice(0,2));
  expect(index.get(2)).toEqual(rows.slice(0,2));
});

it("indexes 10,000 accounts and 100,000 signed ledger amounts without rescanning per profile", () => {
  const leases = Array.from({length:10000},(_,i) => ({...lease,holder:i+1}));
  let reads = 0;
  const ledger = Array.from({length:100000},(_,i) => ({
    get person() { reads++; return i%10000+1; },
    seq:i+1, centipoints:i < 90000 ? 5 : -15,
  }));
  const index = accountActivity(leases,ledger,now);
  expect(index.activeByHolder.size).toBe(10000);
  expect(index.entries.get(10000)?.map(e => e.seq)).toEqual([100000,90000,80000,70000,60000,50000,40000,30000,20000,10000]);
  expect(ledger[0]?.seq).toBe(1);
  let total = 0;
  for (const {holder} of leases) total += index.points.get(holder) ?? 0;
  expect(total).toBe(300000);
  expect(reads).toBe(ledger.length);
});

it("counts each merged record once across authors, askers, answerers and lead credits", () => {
  const records = [
    {type:"question",authors:[1,1],data:{asker:1,answerer:2}},
    {type:"lead",authors:[2],data:{asker_credit:[2,3,3,null,"5",-1,0]}},
    {type:"task",authors:[],data:{asker:4,answerer:5,asker_credit:[6]}},
  ];
  const byPerson = byAccount(records,recordParticipants);
  expect([...byPerson.keys()]).toEqual([1,2,3]);
  expect(byPerson.get(1)).toEqual([records[0]]);
  expect(byPerson.get(2)).toEqual(records.slice(0,2));
  expect(byPerson.get(3)).toEqual([records[1]]);
});

it("uses the same publication cutoff for corrections and original points without altering the snapshot", () => {
  const ledger = [
    {person:1,seq:1,centipoints:100,at:iso(-1)}, {person:1,seq:2,centipoints:-25,at:iso(0)},
    {person:1,seq:3,centipoints:-75,at:iso(1)}, {person:2,seq:4,centipoints:500,at:"invalid"},
    {person:2,seq:5,centipoints:900,at:iso(1)},
  ];
  const result = ledgerAt(ledger,now);
  expect(result.posted).toEqual(ledger.slice(0,2));
  expect(result.totalOmitted).toBe(3);
  expect([...result.omitted]).toEqual([[1,1],[2,2]]);
  expect([...accountActivity([],result.posted,now).points]).toEqual([[1,75]]);
  expect(ledger).toHaveLength(5);
});

it("dates coauthorship independently of later answer credit and breaks same-day ties by ID", () => {
  const row = (id:string, created:string, authors = [1]) =>
    ({id,authors,data:{created,answerer:2},type:"question"});
  const rows = [
    row("later","2026-12-10"), row("B","2026-12-03",[1,2,2]), row("A","2026-12-03"),
    row("question","2026-12-01",[3]), row("future","2026-12-11",[4]),
    row("invalid","2026-02-30",[5]), row("undated","",[6]),
  ];
  const first = earliestAuthored(rows,"2026-12-10");
  expect(first.size).toBe(3);
  expect(first.get(1)).toMatchObject({date:"2026-12-03",count:2,record:{id:"A"}});
  expect(first.get(2)).toMatchObject({date:"2026-12-03",count:1,record:{id:"B"}});
  expect(first.get(3)?.date).toBe("2026-12-01");
});

it("lists every first-day record in stable order across a large author group", () => {
  const authors = Array.from({length:1001},(_,i) => 1001-i);
  const rows = [
    {id:"later",authors,data:{created:"2026-12-10"}},
    {id:"B",authors,data:{created:"2026-12-09"}},
    {id:"A",authors:[...authors,1],data:{created:"2026-12-09"}},
    {id:"earlier",authors:[1],data:{created:"2026-12-01"}},
  ];
  const first = earliestAuthored(rows,"2026-12-10");
  expect([...first.keys()]).toEqual([...authors.slice(0,-1).reverse(),1]);
  expect(first.get(1)).toMatchObject({order:1000,count:1,record:{id:"earlier"}});
  expect(first.get(2)?.records.map(record => record.id)).toEqual(["A","B"]);
  expect(first.get(1001)?.order).toBe(999);
  const reversed = earliestAuthored(rows.reverse(),"2026-12-10");
  expect([...reversed.keys()]).toEqual([...first.keys()]);
  expect(reversed.get(2)?.records.map(record => record.id)).toEqual(["A","B"]);
});

it("keeps published empty lists distinct from missing or undated points and lease data", () => {
  const at = new Date(now).toISOString();
  expect(publishedList([{centipoints:0}],at).reported).toBe(true);
  expect(publishedList([],at)).toEqual({rows:[],reported:true});
  expect(publishedList([lease],at)).toEqual({rows:[lease],reported:true});
  for (const list of [undefined,null]) expect(publishedList(list,at)).toEqual({rows:[],reported:false});
  for (const date of [undefined,"","invalid"]) {
    expect(publishedList([lease],date)).toEqual({rows:[],reported:false});
  }
});

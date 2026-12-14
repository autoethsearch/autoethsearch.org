import { expect, it } from "vitest";
import { reviewIndex, reviewRecord, reviewerWindow } from "../src/lib/reviewer-ranking.ts";

const now = Date.parse("2026-12-10T12:00Z");
const base = { reviewer:1, id:"r1", verdict:"valid", created:"2026-12-10", counted:true } as const;

it("uses the current round's counted votes, separates pending work, and compares duplicate targets", () => {
  const index = reviewIndex([
    {id:"a",state:"accepted",reviews:[base, {...base,id:"r2",counted:false}]},
    {id:"b",state:"refuted",reviews:[{...base,verdict:"not-reproducible"}]},
    {id:"c",state:"duplicate",duplicate_of:"a",reviews:[{...base,verdict:"duplicate-of",duplicate_of:"b"}]},
    {id:"d",state:"duplicate",duplicate_of:"a",reviews:[{...base,verdict:"duplicate-of",duplicate_of:"a"}]},
    {id:"e",state:"accepted",reviews:[base]},
    {id:"f",state:"in-review",reviews:[base]},
  ], new Set(["e"]));
  expect(index.results.get("a")?.get("r2")).toBe("not-counted");
  expect(index.results.get("e")?.get("r1")).toBe("pending");
  const period = reviewerWindow(index.entries,now,null,10,()=>true);
  expect(period.stats.get(1)).toEqual({id:1,decided:4,matched:3,pending:2,excluded:1});
  expect(period.ranks.size).toBe(0);
});

it("ranks only eligible reviewers above the minimum, using rate, volume and stable ID", () => {
  const reviews = (id:number, count:number, matched:number) => Array.from({length:count},(_,i) => ({
    id,at:now,result:i < matched ? "matched" as const : "mismatched" as const,
  }));
  const rows = [...reviews(9,10,9),...reviews(5,20,18),...reviews(4,10,9),...reviews(3,10,10),
    ...reviews(6,9,9),...reviews(7,15,15)];
  const window = reviewerWindow(rows,now,30,10,id=>id !== 7);
  expect([...window.ranks]).toEqual([[3,1],[5,2],[4,3],[9,4]]);
  expect(window.stats.get(7)?.decided).toBe(15);
  expect(window.stats.get(6)?.decided).toBe(9);
});

it("keeps the rolling boundary inclusive and excludes future and undated records", () => {
  const at = now - 7*86400000;
  const rows = [at-1,at,now,now+1,NaN].map(time=>({id:1,at:time,result:"matched" as const}));
  expect(reviewerWindow(rows,now,7,10,()=>true).stats.get(1)?.decided).toBe(2);
  expect(reviewerWindow(rows,now,null,10,()=>true).stats.get(1)?.decided).toBe(3);
});

it("explains excluded votes and keeps coauthors and out-of-period work out of profile totals", () => {
  const index = reviewIndex([{id:"a",state:"accepted",reviews:[
    base,{...base,id:"old",counted:false,reason:"wrong-round"},
    {...base,id:"future",created:"2026-12-11"},{...base,id:"missing",created:undefined},
  ]}],new Set());
  const record = (id:string,person = 1) => reviewRecord(index,"a",id,person,now);
  expect(record("r1")).toMatchObject({result:"matched",at:Date.parse(base.created)});
  expect(record("old")).toMatchObject({result:"not-counted",label:"Excluded · wrong round"});
  expect(record("r1",2)).toEqual({label:"Coauthor · no separate vote"});
  expect(record("other")).toEqual({label:"Not evaluated"});
  for (const id of ["future","missing"]) expect(record(id)).toEqual({label:"Outside ranking dates"});
});

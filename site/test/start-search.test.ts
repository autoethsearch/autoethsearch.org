import { expect, it } from "vitest";
import { findStarts, startIndex, startRows, topicStarts } from "../src/lib/start-search.ts";
import { participationWeek } from "../src/lib/participation-week.ts";

const end = "2026-12-10T12:00:00Z";
const leases = Array.from({length:10001},(_,i) => ({
  id:"LSE-"+String(i).padStart(6,"0"),holder:i%2 ? 11 : 1,task:"TASK-000001",
  issued_at:i === 0 ? end : "2026-12-10T08:30:00Z",state:"released" as const,
}));
const week = participationWeek([...leases,leases[0]!],end)!;
const index = startIndex(week.blocks,id => id === 1 ? "Sample" : "Sample-two",new Map([["TASK-000001","Review wording"]]));

it("finds every start on its exact page and distinguishes handles, IDs and UTC periods", () => {
  const rows = startRows(index,week.starts);
  expect(rows).toHaveLength(10001);
  expect(rows.every(row => week.startLinks.get(row.id) === row.href)).toBe(true);
  expect(findStarts(rows,"@SAMPLE 08:30 wording")).toHaveLength(5000);
  expect(findStarts(rows,"u1")).toHaveLength(5001);
  expect(findStarts(rows,"sample task-000001")).toHaveLength(10001);
  expect(findStarts(rows,"lse-000001")[0]?.href).toBe("/fleet/starts/2026-12-10T08-200/#start-LSE-000001");
  expect(findStarts(rows,"@sample",rows[0]!.period).map(r=>r.id)).toEqual(["LSE-000000"]);
  expect(findStarts(rows,"@sam")).toHaveLength(0);
});

it("rejects incomplete or mistimed search data", () => {
  expect(() => startRows({...index,blocks:[]},1)).toThrow();
  expect(() => startRows({...index,people:{}},week.starts)).toThrow();
  expect(() => startRows({...index,blocks:[[end,[["bad",1,"TASK-000001",0]]]]},1)).toThrow();
});

it("keeps a topic search on its exact task and UTC day without renumbering period pages", () => {
  const starts = participationWeek([
    ...leases.slice(1,51).map(l=>({...l,task:"TASK-0000010",issued_at:"2026-12-10T09:00Z"})),
    {...leases[0]!,issued_at:"2026-12-10T09:30+01:00"},
    {...leases[0]!,id:"LSE-prior",issued_at:"2026-12-09T23:59Z"},
  ],end)!;
  const rows = startRows(startIndex(starts.blocks,()=>"sample",new Map()),starts.starts);
  const scope = topicStarts(rows,"2026-12-10","TASK-000001");
  expect(scope.map(r=>r.href)).toEqual(["/fleet/starts/2026-12-10T08-2/#start-LSE-000000"]);
  expect(findStarts(scope,"u1")).toHaveLength(1);
});

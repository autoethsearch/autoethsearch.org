import { expect, it, vi } from "vitest";
import { focusesFor, mapUrl, recordsFor } from "../src/lib/map-records.ts";

vi.mock("../src/lib/data.ts", () => {
  const pin = { pin:"PIN-R1-test", path:"formal/Test.lean", blob:"abcd" };
  const entry = (id:string, type:string, data:object) => ({ id, type, created:"2026-01-01", data:{baseline:"R1",...data} });
  const rows = [
    entry("c1","coverage",{task:"TASK-000001",pins:[pin,pin]}),
    entry("c2","coverage",{task:"TASK-000101",pins:[{...pin,blob:"changed"}]}),
    entry("g1","graveyard",{subject:"TASK-000101",pins:[pin]}),
    entry("f1","finding",{task:"TASK-000101",pins:[pin]}),
    entry("c3","coverage",{task:"TASK-000101",baseline:"R0",pins:[pin]}),
  ];
  return {
    activeBaselinePins: () => [{data:{id:pin.pin,repo:"ethereum/lean-sphincs",baseline:"R1",commit:"rev",paths:{[pin.path]:pin.blob}}}],
    tasks:[entry("TASK-000101","task",{pins:[pin]})],
    outcomes:new Map([["f1",{state:"withdrawn"}]]),
    nodeIndex:new Map(rows.map(n=>[n.id,n])),
  };
});

it("distinguishes an explicit task from a citation of the same file", () => {
  expect(recordsFor("TASK-000101").map(n=>n.id)).toEqual(["c2","g1"]);
  expect(recordsFor("formal/Test.lean").map(n=>n.id)).toEqual(["c1","g1"]);
  expect(focusesFor("c1")).toEqual(["formal/Test.lean"]);
  expect(focusesFor("c2")).toEqual(["TASK-000101"]);
  expect(focusesFor("g1")).toEqual(["TASK-000101","formal/Test.lean"]);
  expect(focusesFor("f1")).toEqual([]);
  expect(focusesFor("c3")).toEqual([]);
  expect(mapUrl("formal/Test.lean")).toBe("/fleet/?focus=formal%2FTest.lean#map");
});

import { expect, it, vi } from "vitest";
import { authorMapUrl, authorRecords, mappedRecords, connectionRecords, focusesFor, mapTopics, mapUrl, recordsFor } from "../src/lib/map-records.ts";

vi.mock("../src/lib/data.ts", () => {
  const pin = { pin:"PIN-R1-test", path:"formal/Test.lean", blob:"abcd" };
  const entry = (id:string, type:string, data:object, authors = [9]) => ({ id, type, authors, created:"2026-01-01", data:{baseline:"R1",...data} });
  const rows = [
    entry("c1","coverage",{task:"TASK-000001",pins:[pin,pin]},[1,1,2]),
    entry("c2","coverage",{task:"TASK-000101",pins:[{...pin,blob:"changed"}]},[1]),
    entry("g1","graveyard",{subject:"TASK-000101",pins:[pin]},[2]),
    entry("other","coverage",{task:"TASK-000007",pins:[]}),
    entry("f1","finding",{task:"TASK-000101",pins:[pin]}),
    entry("c3","coverage",{task:"TASK-000101",baseline:"R0",pins:[pin]}),
  ];
  return {
    repo:{baselineCurrent:"R1"},
    activeBaselinePins: () => [{data:{id:pin.pin,repo:"ethereum/lean-sphincs",baseline:"R1",commit:"rev",paths:{[pin.path]:pin.blob}}}],
    tasks:[
      entry("TASK-000101","task",{pins:[pin]}),
      entry("TASK-000102","task",{pins:[{...pin,blob:"changed"}]}),
    ],
    findings:[{id:"f1",state:"withdrawn",source:"repo"}],
    outcomes:new Map([["f1",{state:"withdrawn"}]]),
    nodeIndex:new Map(rows.map(n=>[n.id,n])),
  };
});

it("counts only pinned file citations for the revision comparison", async () => {
  const {revisionEvidence} = await import("../src/lib/revision-evidence.ts");
  const evidence = revisionEvidence(["formal/Test.lean","formal/Test.lean","TASK-000101"]);
  expect(evidence.files.map(f => f.path)).toEqual(["formal/Test.lean"]);
  expect(evidence.recent.map(r => r.id)).toEqual(["c1","g1"]);
  expect(evidence.ids.size).toBe(2);
  expect(revisionEvidence(["TASK-000101"]).ids.size).toBe(0);
});

it("credits each coauthor once and omits unrelated, withdrawn and old baseline records", () => {
  const ids = (id:number) => authorRecords.get(id)?.map(i => mappedRecords[i]!.id);
  expect(ids(1)).toEqual(["c1","c2"]);
  expect(ids(2)).toEqual(["c1","g1"]);
  expect(ids(9)).toBeUndefined();
  expect(authorMapUrl(1)).toBe("/fleet/?author=u1#map");
});

it("distinguishes an explicit task from a citation of the same file", () => {
  expect(mapTopics.find(t => t.id === "TASK-000102")?.files).toEqual([]);
  expect(recordsFor("TASK-000101").map(n=>n.id)).toEqual(["c2","g1"]);
  expect(recordsFor("formal/Test.lean").map(n=>n.id)).toEqual(["c1","g1"]);
  expect(connectionRecords("TASK-000101","formal/Test.lean").map(n=>n.id)).toEqual(["g1"]);
  expect(connectionRecords("TASK-000101","formal/Other.lean")).toEqual([]);
  expect(connectionRecords("TASK-000001","formal/Test.lean")).toEqual([]);
  expect(focusesFor("c1")).toEqual(["formal/Test.lean"]);
  expect(focusesFor("c2")).toEqual(["TASK-000101"]);
  expect(focusesFor("g1")).toEqual(["TASK-000101","formal/Test.lean"]);
  expect(focusesFor("f1")).toEqual([]);
  expect(focusesFor("c3")).toEqual([]);
  expect(mapUrl("formal/Test.lean")).toBe("/fleet/?focus=formal%2FTest.lean#map");
});

it("shares only a published record explicitly linked to this topic or pinned file", () => {
  expect(mapUrl("TASK-000101","g1")).toBe("/fleet/?focus=TASK-000101&evidence=g1#map");
  expect(mapUrl("formal/Test.lean","c1")).toBe("/fleet/?focus=formal%2FTest.lean&evidence=c1#map");
  for (const id of ["c1","f1","c3","absent"]) {
    expect(mapUrl("TASK-000101",id)).toBe(mapUrl("TASK-000101"));
  }
  expect(mapUrl("formal/Test.lean","c2")).toBe(mapUrl("formal/Test.lean"));
});

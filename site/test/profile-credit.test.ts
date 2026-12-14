import { expect, it } from "vitest";
import { priorEntry, profileCredit } from "../src/lib/profile-credit.ts";

const first = {seq:1, person:4, subject:"FND-000001", centipoints:200};
const reversal = {...first,seq:4,centipoints:-200,reverses:1};

it("keeps a fully reversed balance distinct from an absent entry across tracks", () => {
  const {subjects,tracks} = profileCredit([
    reversal, {...first,seq:3,subject:"QST-000001",centipoints:400}, first,
    {...first,seq:2,subject:"other",centipoints:-50},
  ],seq => seq === 3 ? "questions" : seq === 2 ? null : "reviews");
  expect(subjects.get(first.subject)).toEqual({latest:4,net:0,count:2});
  expect(subjects.has("FND-000002")).toBe(false);
  expect([...tracks]).toEqual([["reviews",0],["questions",400],[null,-50]]);
});

it("links corrections only to an earlier entry for the same person and subject", () => {
  const index = new Map([[1,first]]);
  expect(priorEntry(reversal,index)).toBe(first);
  for (const patch of [{seq:1},{seq:0},{reverses:2},{reverses:null},{person:3},{subject:"other"}]) {
    expect(priorEntry({...reversal,...patch},index)).toBeUndefined();
  }
});

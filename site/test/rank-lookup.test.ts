import { expect, it } from "vitest";
import { accountFragment, followPath, rankCredit, rankDirectory, readRankQuery } from "../src/lib/rank-lookup.ts";

it("keeps handles, account IDs and table anchors distinct", () => {
  expect(readRankQuery("#handle=001")).toEqual({kind:"handle",value:"001"});
  expect(readRankQuery("#handle=Alice-fixture")).toEqual({kind:"handle",value:"Alice-fixture"});
  expect(readRankQuery("#account=901")).toEqual({kind:"account",value:"901"});
  for (const hash of ["", "#rank-u901", "#account=0", "#account=001", "#account=9007199254740992",
    "#handle=", "#handle=" + "a".repeat(40), "#handle=@bob", "#handle=x/y", "#handle=a&account=9"]) {
    expect(readRankQuery(hash)).toBeNull();
  }
});

it("keeps an unranked published profile addressable by ID when handles collide", () => {
  const d = rankDirectory([
    {id:1,login:"alice",records:1,observer:false,reviews:{}},
    {id:2,login:"ALICE",records:0,observer:true,reviews:{}},
    {id:3,login:null,records:2,observer:false,reviews:{"7d":[4,2,1]}},
  ]);
  expect(d.handles.get("alice")).toBeNull();
  expect(d.ids.get("2")?.observer).toBe(true);
  expect(rankCredit(d.ids.get("1")!,"all",false)).toContain("1 merged record ");
  expect(rankCredit(d.ids.get("2")!,"all",false)).toContain("No merged records");
  expect(rankCredit(d.ids.get("3")!,"7d",true)).toContain("4 decided · 2 pending · 1 excluded");
  expect(rankCredit(d.ids.get("3")!,"30d",true)).toContain("0 decided");
});

it("rejects malformed or duplicate published identities and malformed review totals", () => {
  const row = {id:1,login:"helper",observer:false,records:0,reviews:{}};
  expect(() => rankDirectory([row,row])).toThrow();
  for (const overall of [0,-1,1.5,NaN]) expect(() => rankDirectory([{...row,overall}])).toThrow();
  expect(() => rankDirectory([{...row,login:"other/handle"}])).toThrow();
  expect(() => rankDirectory([{...row,id:0}])).toThrow();
  expect(() => rankDirectory([{...row,reviews:{all:[1,-1,0]}}])).toThrow();
});

it("uses a # prefix to separate stable progress links from numeric handles", () => {
  for (const handle of ["888","@888"]) {
    expect(accountFragment(handle)).toBe("#handle=888");
    expect(followPath(accountFragment(handle)!)).toBe("/fleet/#participant=888");
  }
  expect(accountFragment("#888")).toBe("#account=888");
  expect(followPath("#account=888")).toBe("/fleet/progress/#account=888");
  expect(followPath("#account=9007199254740991")).toBe("/fleet/progress/#account=9007199254740991");
  for (const input of ["#0","#0001","#9007199254740992","@#888","##1","#1&handle=x","x/y","", "@@name"]) {
    expect(accountFragment(input)).toBeNull();
    expect(followPath(input)).toBeNull();
  }
});

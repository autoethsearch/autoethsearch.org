import { expect, it, vi } from "vitest";
import { editions, newsKind, newsPath, stories } from "../src/lib/news.ts";
import { GET } from "../src/pages/news.xml.ts";

vi.mock("../src/lib/data.ts", () => {
  const values = [
    ["FND-1","finding"], ["FND-2","finding"], ["COV-1","coverage"], ["GRV-1","graveyard"], ["L-1","lead"],
  ];
  return {
    repo:{baselineCurrent:"R1"}, buildNow:new Date("2026-03-15"),
    hrefFor:(id:string)=>"/node/"+id+"/", loginOf:(id:number)=>"author-"+id,
    nodeIndex:new Map(values.map(([id,type])=>[id,{id,type,authors:[1,2],title:'One & two',summary:'<a href="x">link</a>',
      created:id==="COV-1"?"2026-03-10":"2026-03-09",data:{kind:"null-result"}}])),
    outcomes:new Map([["FND-1",{state:"accepted"}],["FND-2",{state:"redacted"}]]),
  };
});

it("only lists findings with an accepted decision and excludes outdated and unrelated records", () => {
  for (const state of [undefined, "in-review","withdrawn","refuted","reopened","redacted","intake"]) {
    expect(newsKind({type:"finding",data:{state:"accepted"}},"R1",state)).toBeNull();
  }
  expect(newsKind({type:"coverage",data:{baseline:"R0"}},"R1")).toBeNull();
  expect(newsKind({type:"graveyard",data:{kind:"refutation"}},"R1")).toBeNull();
  expect(stories.map(s=>s.node.id)).toEqual(["COV-1","GRV-1","FND-1"]);
  expect(editions.map(e=>e.items.length)).toEqual([3,1,1,1]);
  expect(newsPath("all")).toBe("/news/");
  expect(newsPath("all",2)).toBe("/news/2/");
  expect(newsPath("coverage",3)).toBe("/news/coverage/3/");
});

it("feeds preserve authors, escape contributor text, and identify records by stable URLs", async () => {
  const response = await GET({} as Parameters<typeof GET>[0]);
  const body = await response.text();
  expect(body).toContain("One &amp; two");
  expect(body).toContain("&lt;a href=&quot;x&quot;&gt;link&lt;/a&gt;");
  expect(body).toContain("<name>author-1</name>");
  expect(body).toContain("<name>author-2</name>");
  expect(body).toContain("/node/COV-1/</id>");
  expect(body).not.toContain("FND-2");
});

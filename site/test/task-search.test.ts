import {expect, it} from "vitest";
import {taskFilter} from "../src/lib/task-search.ts";

const record = {id:"fnd-000012", accounts:["123","456"], names:["bob","123"], text:"fnd-000012 title mentions @alice and #789"};
it("keeps literal text in titles separate from linked coauthors", () => {
  for (const term of ["#123", "#456 @BOB", "@123 title", "Title mentions", "FND-000012"]) expect(taskFilter(term)(record)).toBe(true);
  for (const term of ["#12", "#789", "@alice", "@bo", "FND-000013", "#0123", "#"]) expect(taskFilter(term)(record)).toBe(false);
});
it("checks complete lease IDs exactly across a crowded task", () => {
  const rows = Array.from({length:10000},(_,i) => {
    const id = "lse-"+String(100000+i);
    return {...record,id,text:id+" lse-1000010"};
  });
  expect(rows.filter(taskFilter("LSE-100001 #456"))).toEqual([rows[1]]);
  expect(rows.filter(taskFilter("LSE-1000010"))).toEqual([]);
});

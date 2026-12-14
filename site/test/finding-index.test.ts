import { expect, it } from "vitest";
import { findingIndex } from "../src/lib/finding-index.ts";
import { profileLinks } from "../src/lib/profile-links.ts";

it("keeps all coauthors, removes repeated values and preserves publication order", () => {
  const rows = [["b","a","b"],["a"],["b"]];
  const index = findingIndex(rows,row => row);
  expect(index.values).toEqual(["a","b"]);
  expect(index.rowsFor("b")).toEqual([rows[0],rows[2]]);
  expect(index.rowsFor("missing")).toEqual([]);
  expect(index.scoped([rows[1]!])).toEqual([{value:"a",n:2},{value:"b",n:2}]);
});

it("limits large lists to matching values while keeping global counts", () => {
  const rows = Array.from({length:10000},(_,i) => ["finder-"+i, "common"]);
  const index = findingIndex(rows,row=>row);
  expect(index.scoped(rows)).toHaveLength(10001);
  expect(index.scoped([])).toEqual([]);
  expect(index.scoped(index.rowsFor("finder-9999"))).toEqual([{value:"common",n:10000},{value:"finder-9999",n:1}]);
  expect(rows.reduce((n,_,i)=>n+index.scoped(index.rowsFor("finder-"+i)).length,0)).toBe(20000);
});

it("separates reused names and reserved ID spellings in coauthor filters", () => {
  const paths = profileLinks([{id:1,login:"alice"},{id:2,login:"ALICE"},{id:3,login:"u1"},{id:4,login:"bob"}]);
  const rows = [[1,2],[1,3],[2,4]];
  const index = findingIndex(rows,row=>row.map(id=>paths.aliases.get(id) ?? "u"+id));
  expect(index.values).toEqual(["bob","u1","u2","u3"]);
  expect(index.rowsFor("u1")).toEqual([[1,2],[1,3]]);
  expect(index.rowsFor("u2")).toEqual([[1,2],[2,4]]);
});

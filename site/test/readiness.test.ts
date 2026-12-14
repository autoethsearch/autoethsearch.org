import { expect, it } from "vitest";
import { progress, queueItems, publishedQueue, linkIntake } from "../src/lib/readiness.ts";
import type { FindingRow } from "../src/lib/data.ts";

it("requires a reviewed conclusion even when there is evidence", () => {
  const records = new Map([["FND-1", "/"]]);
  const item = { id: "FND-1", source: "repo", state: "in-review", outcome: {
    reviews: [{counted: true, reviewer: 2}, {counted: true, reviewer: 2}, {counted: false, reviewer: 1}],
  }} as unknown as FindingRow;
  expect(progress([item], records, false)).toEqual({reviewers: 1, pending: 1, incomplete: 0, next: "Resolve open findings"});
  expect(progress([], records, false).next).toBe("Request an independent assessment");
  expect(progress([], records, true).next).toBe("Read reviewed conclusion");
  expect(progress([], new Map(), false).next).toBe("Collect evidence");
});
it("puts failures and delays first and ignores malformed rows", () => {
  const p = {number: 1, owner: "octo", draft: false, updated: "2026-01-01T00:00:00Z", failed: false, pending: false, blocked: false, review: "REVIEW_REQUIRED"};
  const result = queueItems([p, {...p, number: 2, failed: true}, {...p, number: 3, pending: true}, null, {number: -3}], Date.parse(p.updated) + 1800000);
  expect(result?.map(r => r.action)).toEqual(["Inspect failed checks", "Inspect delayed checks", "Needs independent review"]);
  expect(queueItems(null, 0)).toBeNull();
});

it("distinguishes an empty queue from an unreadable one", () => {
  expect(queueItems([],0)).toEqual([]);
  expect(queueItems([null,{number:0}],0)).toBeNull();
});

it("links only active intake claims matching both the public receipt and account", () => {
  const repo = "https://github.com/example/review";
  const updated = "2026-01-01T00:00:00Z";
  const pulls = queueItems([{number:42,owner:"Octo",updated,draft:false,failed:false,pending:true,blocked:false}],Date.parse(updated))!;
  const claim = {id:"FND-000001",pr:42,pr_url:repo+"/pull/42",state:"intake",author_login:"octo"};
  const {claimsByPull,pullByClaim} = linkIntake([
    claim,{...claim,id:"FND-000002"},
    {...claim,id:"FND-000003",pr_url:repo+"-fork/pull/42"},
    {...claim,id:"FND-000004",author_login:"other"},
    {...claim,id:"FND-000005",pr:43},
    ...["redacted","intake-rejected","withdrawn"].map(state => ({...claim,id:state,state})),
  ],pulls,repo);
  expect(claimsByPull.get(42)).toEqual(["FND-000001","FND-000002"]);
  expect(pullByClaim.size).toBe(2);
  expect(pullByClaim.get(claim.id)?.action).toBe("Wait for checks");
});


it("publishes only unambiguous rows in the first 100 requests", () => {
  const p = {number:1,owner:"octo",updated:"2026-01-01T00:00Z",draft:false,failed:false,pending:true,blocked:false};
  const rows = Array.from({length:100},(_,i) => ({...p,number:i+1}));
  expect(publishedQueue([p,null],0)).toBeNull();
  expect(publishedQueue([p,p],0)).toBeNull();
  expect(publishedQueue([...rows,null],0)).toHaveLength(100);
  expect(publishedQueue([],0)).toEqual([]);
});

it("keeps incomplete outcomes out of assessment totals and flags gaps even with a reviewed answer", () => {
  const item = (id:string, reviewer:number, fields:object = {}) => ({
    id, source:"repo", state:"in-review", outcome:{reviews:[{counted:true,reviewer}]}, ...fields,
  }) as unknown as FindingRow;
  const records = new Map(["a","b","c","d","e"].map(id => [id,"/"]));
  const rows = [
    item("a",1), item("b",1,{state:"accepted"}), item("c",2,{reviewUnavailable:true}),
    item("d",3,{state:"accepted",uncertainReviewLink:true}), item("e",4,{source:"intake"}),
    item("elsewhere",5,{reviewUnavailable:true}),
  ];
  expect(progress(rows,records,true)).toEqual({
    reviewers:1,pending:1,incomplete:2,next:"Check incomplete reviews",
  });
  expect(progress(rows.slice(2),records,false)).toEqual({
    reviewers:null,pending:null,incomplete:2,next:"Check incomplete reviews",
  });
});

import { expect, it } from "vitest";
import type { DeriveContext } from "@sphincs/checker";
import type { FindingRow } from "../src/lib/data.ts";
import { nullResultReviews, progress } from "../src/lib/readiness.ts";
import { topicReview } from "../src/lib/topic-review.ts";

const record = (id:string, extra = {}) => ({data:{id, baseline:"R2", kind:"null-result", subject:"TASK-000301", authors:[1], ...extra}});
const vote = (subject:string, reviewer:number, round = 2) => ({
  data:{id:subject + reviewer, subject, authors:[reviewer], review_round:round, created:"2026-12-15", verdict:"valid"},
});
const repo = {
  baselineCurrent:"R2",
  graveyard:[record("a"), record("b"), record("old",{baseline:"R1"}), record("deprecated"), record("other",{kind:"withdrawn"}), record("elsewhere")],
  reviews:[vote("a",1),vote("a",2),vote("a",3),vote("a",4,1),vote("b",3),vote("b",5),vote("elsewhere",6)],
} as unknown as Parameters<typeof nullResultReviews>[0];
const ctx = {people:()=>({tier:"T1",badge:false,conflicted:false})} as unknown as DeriveContext;
const finding = {id:"f", source:"repo", state:"in-review",outcome:{reviews:[{counted:true,reviewer:2}]}} as unknown as FindingRow;
const records = new Set(["a","b","f"]);

it("counts people once across direct active results and findings, excluding authors and old rounds", () => {
  const votes = nullResultReviews(repo,ctx,id=>id==="deprecated"?"deprecated":"draft",false);
  expect([...votes.negatives.keys()]).toEqual(["a","b","elsewhere"]);
  expect(progress([finding],records,false,votes)).toEqual({
    reviewers:3,pending:1,incomplete:0,next:"Resolve open findings",
  });
  const result = topicReview([],new Set(["a"]),false,votes);
  expect(result.stage).toBe("votes");
  expect(result.summary).toContain("2 counted reviewers");
});

it("keeps unavailable vote counts separate from known zero and unresolved finding counts", () => {
  const partial = nullResultReviews(repo,ctx,id=>id==="b"?null:"draft",false);
  expect(progress([finding],records,false,partial)).toMatchObject({reviewers:2,pending:1,incomplete:1});
  expect(progress([],new Set(["b"]),false,partial)).toMatchObject({reviewers:null,pending:0,incomplete:1});
  const missing = nullResultReviews(repo,ctx,()=>"draft",true);
  expect(progress([finding],records,false,missing)).toEqual({
    reviewers:null,pending:null,incomplete:3,next:"Check incomplete reviews",
  });
});

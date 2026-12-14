import { expect, it } from "vitest";
import type { FindingRow } from "../src/lib/data.ts";
import { reviewTaskEvidence } from "../src/lib/review-task-evidence.ts";

const now = new Date("2026-12-10T12:00Z");
const task = {id:"TASK-1",finding:"FND-1",round:1,state:"done",escalation:true,active:0,submitted:1};
const groups = new Map([[task.finding,[task]]]);
const lease = {id:"LSE-1",task:task.id,holder:11,issued_at:"2026-12-01T10:00Z",
  state:"fulfilled" as const,kind:"finding-review"};
const archived = {review:"REV-1",lease:lease.id,task:task.id,holder:11,issued_at:lease.issued_at};
function finding(round=1,counted=true) {
  return {id:task.finding,state:"in-review",outcome:{review_round:round,reviews:[{id:"REV-1",counted}]},
    bundle:{decisions:[],reviews:[{data:{id:"REV-1",authors:[11],subject:"FND-1",review_round:1,
      lease:lease.id,created:"2026-12-01",verdict:"valid"}}]}} as unknown as FindingRow;
}

it("links a merged review in both directions across the snapshot retention boundary", () => {
  const links = reviewTaskEvidence(groups,[finding()],[lease],[],now,14);
  expect(links.byReview.get("REV-1")).toBe(task.id);
  expect(links.byTask.get(task.id)).toEqual([{id:"REV-1",reviewer:11,verdict:"valid",status:"Counted this round"}]);
  expect(reviewTaskEvidence(groups,[finding()],[],[archived],now,14)).toEqual(links);
  for (const [claim,status] of [[finding(2),"Earlier round"],[finding(1,false),"Not counted"],
    [{...finding(),uncertainReviewLink:true},"Incomplete review links"]] as const) {
    expect(reviewTaskEvidence(groups,[claim],[],[archived],now,14).byTask.get(task.id)?.[0]?.status).toBe(status);
  }
});

it("withholds ambiguous and mismatched links even when there is a submission", () => {
  for (const change of [{review:"REV-2"},{lease:"LSE-2"},{holder:12},{task:"TASK-2"},{issued_at:"2026-12-02"}]) {
    expect(reviewTaskEvidence(groups,[finding()],[],[{...archived,...change}],now,14).byReview.size).toBe(0);
  }
  expect(reviewTaskEvidence(groups,[finding()],[lease],[archived],now,14).byReview.size).toBe(0);
  expect(reviewTaskEvidence(groups,[finding()],[{...lease,state:"released"}],[],now,14).byTask.size).toBe(0);
  expect(reviewTaskEvidence(groups,[finding(),finding()],[],[archived],now,14).byTask.size).toBe(0);
  const later = new Map([[task.finding,[{...task,round:2}]]]);
  expect(reviewTaskEvidence(later,[finding()],[],[archived],now,14).byTask.size).toBe(0);
});

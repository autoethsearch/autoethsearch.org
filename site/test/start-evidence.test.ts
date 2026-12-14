import { expect, it } from "vitest";
import type { FindingRow } from "../src/lib/data.ts";
import { startEvidence } from "../src/lib/start-evidence.ts";

const now = Date.parse("2026-12-10T12:00Z");
const claim = {id:"LSE-1",task:"TASK-1",holder:1,kind:"area-review",issued_at:"2026-12-09T12:00Z"};
const vote = {...claim,id:"LSE-2",task:"TASK-2",holder:2,kind:"finding-review"};
const receipt = {holder:1,lease:claim.id,task:claim.task,number:12};
const target = () => ({finding:"FND-1",round:2});
function fixture() {
  return {
    id:"FND-1",source:"repo",state:"accepted",authors:[3,1],created:"2026-12-09",
    outcome:{review_round:2,reviews:[{id:"REV-1",counted:true}]},
    bundle:{finding:{data:{task:claim.task,lease:claim.id}},decisions:[],reviews:[{data:{
      subject:"FND-1",id:"REV-1",review_round:2,verdict:"valid",lease:vote.id,authors:[2],created:"2026-12-10",
    }}]},
  } as unknown as FindingRow;
}

it("links a coauthor's start to the outcome and a reviewer's start to the exact vote", () => {
  const links = startEvidence([claim,vote],[fixture()],[receipt],target,now);
  expect(links.get(claim.id)).toEqual([
    {href:"/board/queue/#pr-12",label:"Open PR #12 · checks"},
    {href:"/findings/FND-1/#quorum-h",label:"FND-1 · accepted · Counted reviews"},
  ]);
  expect(links.get(vote.id)).toEqual([{href:"/findings/FND-1/#REV-1",label:"REV-1 · valid · Counted this round"}]);
  const gap = startEvidence([claim,vote],[{...fixture(),uncertainReviewLink:true}],[],target,now);
  for (const rows of gap.values()) expect(rows[0]?.label).toContain("Incomplete review links");
});

it("withholds ambiguous, mismatched, redacted and out-of-window records", () => {
  const f = fixture();
  for (const l of [{...claim,holder:4},{...claim,task:"TASK-3"}])
    expect(startEvidence([l],[f],[receipt],target,now).size).toBe(0);
  expect(startEvidence([claim,claim],[f],[receipt],target,now).size).toBe(0);
  for (const subject of [null,{finding:"FND-2"},{finding:"FND-1",round:1}])
    expect(startEvidence([vote],[f],[],()=>subject,now).size).toBe(0);
  expect(startEvidence([vote],[f],[],target,Date.parse("2026-12-09T23:59Z")).size).toBe(0);
  expect(startEvidence([claim],[{...f,created:"2026-12-08"}],[],target,now).size).toBe(0);
  expect(startEvidence([claim,vote],[{...f,state:"redacted"}],[],target,now).size).toBe(0);
});

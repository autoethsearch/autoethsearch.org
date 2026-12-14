import { expect, it } from "vitest";
import { indexReviewAssignments, pendingStage } from "../src/lib/review-assignments.ts";

const finding = "FND-000014";
const task = "TASK-900001";
const clock = Date.parse("2026-12-10T12:00:00Z");
const review = {finding, round:2, escalation:false};
const lease = {id:"LSE-000001",task,kind:"finding-review",state:"active" as const,
  issued_at:"2026-12-10T11:00:00Z",expires_at:"2026-12-10T12:30:00Z",hard_deadline:"2026-12-10T13:00:00Z"};

it("keeps the initial wait separate from escalation slots and orders public assignments by deadline", () => {
  const other = "TASK-900002";
  const index = indexReviewAssignments([{id:task,finding_review:review},
    {id:other,finding_review:{...review,escalation:true}}],[
    lease,{...lease,id:"LSE-000002",task:other,hard_deadline:"2026-12-10T12:05:00Z"},
    {...lease,id:"LSE-000003",state:"released"},{...lease,id:"LSE-000004",kind:"area-review"},
  ],clock,new Map());
  expect(index.activeReviewLeases(finding)).toBe(1);
  expect(index.byFinding.get(finding)?.map(l => l.id)).toEqual(["LSE-000002","LSE-000001"]);
  expect(index.byLease.get("LSE-000002")).toEqual({...review,escalation:true});
  expect(index.unlinked).toBe(0);
});

it("respects the API state barrier after a deadline without presenting an expired assignment as active", () => {
  const index = indexReviewAssignments([{id:task,finding_review:review}],[lease],Date.parse(lease.expires_at),new Map());
  expect(index.activeReviewLeases(finding)).toBe(1);
  expect(index.byFinding.has(finding)).toBe(false);
});

it("recognizes legacy subjects and reports missing or malformed links without guessing from titles", () => {
  const index = indexReviewAssignments([{id:task,finding_review:{...review,round:0}}],[
    lease,{...lease,id:"LSE-000002",task:finding},{...lease,id:"LSE-000003",task:"TASK-000123"},
  ],clock,new Map([["TASK-000123",finding]]));
  expect(index.unlinked).toBe(1);
  expect(index.activeReviewLeases(finding)).toBe(2);
  expect(index.byLease.has(lease.id)).toBe(false);
});

it("explains only initial waits and counts elapsed deadlines separately from public work", () => {
  const other = "TASK-900002";
  const index = indexReviewAssignments([{id:task,finding_review:review},
    {id:other,finding_review:{...review,escalation:true}}],[
    lease,{...lease,id:"LSE-000002",hard_deadline:new Date(clock).toISOString()},
    {...lease,id:"LSE-000003",task:other,expires_at:new Date(clock).toISOString()},
    {...lease,id:"LSE-000004",state:"released",expires_at:new Date(clock).toISOString()},
  ],clock,new Map());
  expect(index.initialWait({id:finding,state:"in-review"})).toEqual({total:2,overdue:1});
  expect(index.byFinding.get(finding)?.length).toBe(1);
  expect(index.initialWait({id:finding,state:"accepted"})).toBeUndefined();
  expect(index.initialWait({id:finding,state:"escalated-review"})).toBeUndefined();
  expect(index.initialWait({id:"FND-000099",state:"in-review"})).toBeUndefined();
  expect(index.initialWait()).toBeUndefined();
});

it("keeps earlier and unversioned deadlines out of the current review stage", () => {
  const tasks = [review,{...review,round:1},{...review,escalation:true}].map((finding_review,i) =>
    ({id:"TASK-"+(900001+i),finding_review}));
  const leases = [task,tasks[1]!.id,tasks[2]!.id,finding,task,task].map((id,i) => ({
    ...lease,task:id,id:"LSE-"+(900001+i),hard_deadline:"2026-12-10T12:"+["20","01","15","02","10","00"][i]+":00Z",
  }));
  const index = indexReviewAssignments(tasks,leases,clock,new Map());
  const stages = index.stages(finding,2);
  expect(stages).toMatchObject({currentCount:3,otherCount:1,unknownCount:1});
  expect(stages.rows.map(r => [r.round,r.escalation,r.count,r.next.id])).toEqual([
    [2,false,2,"LSE-900005"],[2,true,1,"LSE-900003"],[1,false,1,"LSE-900002"],[undefined,false,1,"LSE-900004"],
  ]);
  expect(index.activeReviewLeases(finding)).toBe(5);
  expect(index.stages(finding).rows[0]!.next.id).toBe("LSE-900002");
  expect(index.stages("FND-000099",1).rows).toEqual([]);
});

it("distinguishes maintainer decisions, contested claims and the correct round and review stage", () => {
  const index = indexReviewAssignments([{id:task,finding_review:review}],[lease],clock,new Map());
  const current = index.stages(finding,2);
  expect(pendingStage("maintainer-decision",2,current,false)).toBe("maintainer");
  expect(pendingStage("contested",2,current,false)).toBe("contested");
  expect(pendingStage("reopened",2,current,false)).toBe("assigned");
  expect(pendingStage("escalated-review",2,current,false)).toBe("idle");
  expect(pendingStage("in-review",3,index.stages(finding,3),false)).toBe("idle");
  const escalation = indexReviewAssignments([{id:task,finding_review:{...review,escalation:true}}],[lease],clock,new Map());
  expect(pendingStage("escalated-review",2,escalation.stages(finding,2),false)).toBe("assigned");
  expect(pendingStage("in-review",2,escalation.stages(finding,2),false)).toBe("idle");
});

it("never infers an idle stage from incomplete links, missing snapshots or unknown rounds", () => {
  const legacy = indexReviewAssignments([],[{...lease,task:finding}],clock,new Map());
  expect(pendingStage("in-review",1,legacy.stages(finding,1),false)).toBe("unknown");
  const invalid = indexReviewAssignments([{id:task,finding_review:review}],[{...lease,expires_at:"invalid"}],clock,new Map());
  expect(pendingStage("in-review",2,invalid.stages(finding,2),false)).toBe("unknown");
  const empty = indexReviewAssignments([],[],clock,new Map()).stages(finding,1);
  expect(pendingStage("in-review",1,empty,true)).toBe("unknown");
  expect(pendingStage("in-review",undefined,empty,false)).toBe("unknown");
  expect(pendingStage("in-review",1,empty,false)).toBe("idle");
  const expired = indexReviewAssignments([{id:task,finding_review:review}],[lease],Date.parse(lease.expires_at),new Map());
  expect(pendingStage("in-review",2,expired.stages(finding,2),false)).toBe("idle");
  expect(expired.initialWait({state:"in-review",id:finding})).toEqual({total:1,overdue:1});
});

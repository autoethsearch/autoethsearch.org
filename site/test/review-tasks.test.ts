import { expect, it } from "vitest";
import type { FindingRow } from "../src/lib/data.ts";
import { indexReviewAssignments } from "../src/lib/review-assignments.ts";
import { escalationForRound, indexReviewTasks, publicReviewFindings } from "../src/lib/review-tasks.ts";

const finding = "FND-1";
const now = Date.parse("2026-12-10T12:00Z");
const task = {id:"TASK-1",state:"open" as const,slots:5,active:4,fulfilled:1,holders:[],
  finding_review:{finding,round:2,escalation:false}};
const lease = {id:"LSE-1",task:task.id,state:"active" as const,kind:"finding-review",
  issued_at:"2026-12-10T11:00Z",expires_at:"2026-12-10T12:40Z",hard_deadline:"2026-12-10T13:00Z"};

it("orders review rounds, includes unassigned tasks and links only unexpired deadlines", () => {
  const tasks = [{...task,id:"TASK-2",finding_review:{finding,round:2,escalation:true}},
    {...task,id:"TASK-3",finding_review:{finding,round:1,escalation:false}},task];
  const index = indexReviewAssignments(tasks,[lease,{...lease,id:"LSE-2",hard_deadline:"2026-12-10T12:05Z"},
    {...lease,id:"LSE-3",expires_at:"2026-12-10T12:00Z"},{...lease,id:"LSE-4",issued_at:"2026-12-10T12:01Z"}],now,new Map());
  const rows = indexReviewTasks(tasks,index,new Set([finding])).get(finding)!;
  expect(rows.map(t=>t.id)).toEqual(["TASK-1","TASK-2","TASK-3"]);
  expect(rows[0]).toMatchObject({active:2,submitted:1,next:{id:"LSE-2",at:now+300000}});
  expect(rows[1]).toMatchObject({active:0,escalation:true});
  expect(rows[1]?.next).toBeUndefined();
  expect(index.activeReviewLeases(finding)).toBe(4);
});

it("does not attribute conflicting task links to the last row or fall back to an older target", () => {
  const tasks = [task,{...task,finding_review:{...task.finding_review,finding:"FND-2"}},
    {...task,id:"TASK-2",flagged:true},{...task,id:"TASK-3",finding_review:{...task.finding_review,round:0}}];
  const index = indexReviewAssignments(tasks,[lease],now,new Map([["TASK-1",finding],["TASK-3",finding]]));
  expect(index.targetFor("TASK-1")).toBeNull();
  expect(index.targetFor("TASK-3")).toBeNull();
  expect(index.unlinked).toBe(1);
  expect(indexReviewTasks(tasks,index,new Set([finding,"FND-2"])).size).toBe(0);
});

it("withholds review links after redactions and for ambiguous IDs", () => {
  const f = {id:finding,source:"repo",state:"accepted",bundle:{decisions:[]}} as unknown as FindingRow;
  expect(publicReviewFindings([f],[])).toEqual([f]);
  expect(publicReviewFindings([f,f],[])).toEqual([]);
  expect(publicReviewFindings([f],[{id:finding,state:"redacted"}])).toEqual([]);
  const redacted = {...f,bundle:{decisions:[{data:{kind:"redaction"}}]}} as unknown as FindingRow;
  expect(publicReviewFindings([redacted],[])).toEqual([]);
});

it("reports the exact escalation merge requirement independently of capacity and vote count", () => {
  function rows(merged:number,required:number) {
    const tasks = [{...task,slots:100,fulfilled:3,finding_review:{finding,round:2,escalation:true},
      escalation_progress:{merged,required}}];
    return indexReviewTasks(tasks,indexReviewAssignments(tasks,[],now,new Map()),new Set([finding])).get(finding)!;
  }
  expect(escalationForRound(rows(1,2),2,false)).toEqual({id:task.id,submitted:3,merged:1,required:2});
  expect(escalationForRound(rows(3,2),2,true)?.merged).toBe(3);
  expect(escalationForRound(rows(1,2),2,true)).toBeUndefined();
  expect(escalationForRound(rows(1,2),1,false)).toBeUndefined();
  expect(escalationForRound([...rows(1,2),...rows(1,2)],2,false)).toBeUndefined();
  for (const [merged,required] of [[4,2],[0,101],[0,0],[1.5,2],[-1,2]] as const) {
    expect(escalationForRound(rows(merged,required),2,merged>=required)).toBeUndefined();
  }
});

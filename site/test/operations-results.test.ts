import { expect, it } from "vitest";
import type { FindingRow } from "../src/lib/data.ts";
import { indexFollowUpTasks } from "../src/lib/follow-up-tasks.ts";
import { discoveries, validation } from "../src/lib/operations-results.ts";

const finding = {
  source:"repo", id:"FND-000001", state:"accepted", verified:"medium", created:"2026-12-01",
  bundle:{ finding:{ data:{ baseline:"R2" } }, decisions:[] },
  outcome:{ quorum_needed:1, badge_needed:false, reviews:[
    { reviewer:1, counted:false, created:"2026-12-01" },
    { reviewer:2, counted:true, created:"2026-12-03", level:"medium", verdict:"valid" },
  ] },
} as unknown as FindingRow;

it("separates participant support from automatic decisions and incomplete outcomes", () => {
  const noVotes = { ...finding, outcome:{...finding.outcome!, reviews:[]} };
  const result = validation([
    finding, noVotes, {...noVotes, state:"in-review"}, {...finding, state:"redacted"},
    {...finding, reviewUnavailable:true}, {...finding, bundle:undefined},
    {...finding, created:"2026-12-04"}, {...finding, state:"withdrawn"},
  ], "R2", "2026-12-10");
  expect(result).toEqual({assessed:4, incomplete:1, withVotes:2, pending:1, accepted:3, supported:2, wait:{count:1,value:2}});
  expect(validation([finding],"R1","2026-12-10").assessed).toBe(0);
});

it("counts a question once per outcome and ignores historical or ambiguous task links", () => {
  const subject = "LEAD-auto-FND-000003-1";
  const task = { id:"TASK-000001", state:"open" as const, slots:1, active:0, fulfilled:0,
    holders:[], follow_up:{subject,baseline:"R2",targets:[]} };
  const link = (duplicate:boolean) => indexFollowUpTasks([
    task, { ...task, id:"TASK-000002", follow_up:{...task.follow_up,baseline:"R1"} },
    ...(duplicate ? [{...task, id:"TASK-000003"}] : []),
  ], new Set([subject]),"R2");
  const nodes = [
    {id:finding.id,type:"finding",data:{task:task.id,baseline:"R2"},created:"2026-12-01"},
    {id:"GRV-000001",type:"graveyard",data:{subject:task.id,baseline:"R2",kind:"null-result"},created:"2026-12-02"},
  ];
  expect(discoveries(link(false),nodes.concat(nodes),[finding])).toEqual({questions:1,claims:1,supported:1,negative:1});
  expect(discoveries(link(false),nodes,[{...finding, uncertainReviewLink:true}]).supported).toBe(0);
  expect(discoveries(link(true),nodes,[finding])).toEqual({questions:0,claims:0,supported:0,negative:0});
});

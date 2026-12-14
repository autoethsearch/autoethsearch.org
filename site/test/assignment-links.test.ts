import { expect, it } from "vitest";
import { assignmentLinks } from "../src/lib/assignment-links.ts";

const now = Date.parse("2030-01-02");
const lease = {id:"LSE-000001",task:"TASK-000001",holder:23,state:"active" as const,
  issued_at:"2030-01-01",expires_at:"2030-01-03",hard_deadline:"2030-01-04"};
const task = {id:lease.task,data:{},holders:[{lease:lease.id,id:23}]};

it("links exactly one active assignment shared by the snapshot task and lease", () => {
  expect(assignmentLinks([task],[lease],now).get(lease.id)).toBe("/node/TASK-000001/#assignment-LSE-000001");
  for (const tasks of [[],[task,task],[{...task,data:undefined}],[{...task,id:"TASK-000002"}],
    [{...task,holders:[...task.holders,...task.holders]}]]) {
    expect(assignmentLinks(tasks,[lease],now).size).toBe(0);
  }
  for (const leases of [[],[lease,{...lease,state:"expired" as const}],[{...lease,holder:45}],
    [{...lease,issued_at:"2030-01-03"}],[{...lease,hard_deadline:"2030-01-02"}],[{...lease,state:"released" as const}]]) {
    expect(assignmentLinks([task],leases,now).size).toBe(0);
  }
});

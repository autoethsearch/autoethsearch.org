import { expect, it } from "vitest";
import { activityArchiveLabels } from "../src/lib/activity-baseline.ts";

it("labels only older record revisions and the exact leases for older assignments", () => {
  const labels = activityArchiveLabels("R10", [
    {id:"COV-LSE-000010", data:{baseline:"R9"}},
    {id:"TASK-000001", data:{baseline:"R1"}},
    {id:"TASK-000002", data:{baseline:"R10"}},
    {id:"TASK-000003", data:{baseline:"R11"}},
    {id:"TASK-000004", data:{baseline:"R01"}},
    {id:"COD-unknown-r1", data:{}},
    {id:"FND-000001", data:{baseline:"R8"}},
  ], [
    {id:"TASK-900001", baseline:"R1"},
    {id:"TASK-900002", baseline:"R10"},
  ], [
    {id:"LSE-000001", task:"TASK-000001"},
    {id:"LSE-000002", task:"TASK-900001"},
    {id:"LSE-000003", task:"TASK-900002"},
    {id:"LSE-000004", task:"TASK-999999"},
    {id:"LSE-000005", task:"FND-000001"},
  ]);
  expect(Object.fromEntries(labels)).toEqual({
    "COV-LSE-000010":"R9 archive", "TASK-000001":"R1 archive", "TASK-900001":"R1 archive",
    "FND-000001":"R8 archive", "LSE-000005":"R8 archive",
    "LSE-000001":"R1 archive", "LSE-000002":"R1 archive",
  });
});

it("omits ambiguous assignments and unknown active revisions", () => {
  const task = {id:"TASK-000001",data:{baseline:"R1"}};
  const leases = [{id:"LSE-000001",task:task.id},{id:"LSE-000001",task:"TASK-000002"}];
  expect(activityArchiveLabels("R2",[task],[],leases).has("LSE-000001")).toBe(false);
  expect(activityArchiveLabels("R2",[task],[{id:task.id,baseline:"R2"}],leases).size).toBe(0);
  expect(activityArchiveLabels("unknown",[task],[],leases).size).toBe(0);
});

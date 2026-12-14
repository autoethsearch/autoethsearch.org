import { assignmentLinks } from "./assignment-links.ts";
import { buildNow, snapshot, findings, nodeIndex, tasks } from "./data.ts";
import { handIns } from "./public-queue.ts";
import { taskRecords } from "./task-work.ts";

export const recordsByTask = taskRecords(nodeIndex.values(),
  new Map(tasks.map(t => [t.id,t.data?.baseline])), findings);
export const pullsByTask = new Map<string,NonNullable<typeof handIns>>();
for (const pull of handIns ?? []) {
  if (!pull.task) continue;
  const rows = pullsByTask.get(pull.task) ?? [];
  rows.push(pull);
  pullsByTask.set(pull.task,rows);
}

export function taskWorkLabel(id:string) {
  const count = recordsByTask.get(id)?.length ?? 0;
  const open = pullsByTask.get(id)?.length ?? 0;
  const labels = [];
  if (count) labels.push(count + (count === 1 ? " published record" : " published records"));
  if (open) labels.push(open + (open === 1 ? " open submission" : " open submissions"));
  return labels.join(" · ");
}

export const publishedAssignments = assignmentLinks(tasks,snapshot.leases,buildNow.getTime());

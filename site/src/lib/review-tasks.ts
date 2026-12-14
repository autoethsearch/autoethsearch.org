import { TASK_STATES, type SnapshotTaskLive } from "@sphincs/checker";
import type { FindingRow } from "./data.ts";
import { deadline } from "./fleet.ts";
import { publicFinding } from "./review-events.ts";
import type { indexReviewAssignments } from "./review-assignments.ts";

type Assignments = ReturnType<typeof indexReviewAssignments>;
type ReviewTask = {
  id:string; finding:string; round:number; escalation:boolean; state:string; submitted:number; active:number;
  next?:{id:string; at:number};
  progress?:SnapshotTaskLive["escalation_progress"];
};

export function publicReviewFindings(findings:FindingRow[], intake:{id:string;state:string}[]) {
  const hidden = new Set(intake.filter(i => i.state === "redacted").map(i => i.id));
  const seen = new Set<string>();
  for (const f of findings) {
    if (seen.has(f.id)) hidden.add(f.id);
    seen.add(f.id);
  }
  return findings.filter(f => publicFinding(f) && !hidden.has(f.id));
}

// Include generated review tasks even before the first assignment. Only
// nonexpired assignments have a corresponding deadline in the public queue.
export function indexReviewTasks(tasks:SnapshotTaskLive[], assignments:Assignments, published:Set<string>) {
  const groups = new Map<string,ReviewTask[]>();
  const byTask = new Map<string,ReviewTask>();
  for (const t of tasks) {
    const link = assignments.links.get(t.id);
    if (!link || !published.has(link.finding) || !/^TASK-\d+$/.test(t.id) || t.flagged ||
        !TASK_STATES.includes(t.state) || !Number.isSafeInteger(t.fulfilled) || t.fulfilled < 0) continue;
    const row:ReviewTask = {id:t.id,finding:link.finding,round:link.round,escalation:link.escalation,state:t.state,
      submitted:t.fulfilled,active:0};
    const progress = t.escalation_progress;
    if (link.escalation && progress && Number.isSafeInteger(progress.merged) &&
        progress.merged >= 0 && progress.merged <= t.fulfilled && Number.isSafeInteger(progress.required) &&
        progress.required > 0 && Number.isSafeInteger(t.slots) && progress.required <= t.slots) {
      row.progress = progress;
    }
    byTask.set(t.id,row);
    const list = groups.get(link.finding) ?? [];
    list.push(row);
    groups.set(link.finding,list);
  }
  for (const [finding,list] of groups) {
    for (const lease of assignments.byFinding.get(finding) ?? []) {
      const row = byTask.get(lease.task);
      if (!row || row.finding !== finding) continue;
      row.active++;
      const at = deadline(lease);
      if (!row.next || row.next.at > at) row.next = {id:lease.id,at};
    }
    list.sort((a,b) => b.round - a.round || Number(a.escalation) - Number(b.escalation) || a.id.localeCompare(b.id));
  }
  return groups;
}

// A count alone cannot close a round. Omit contradictory or ambiguous totals.
export function escalationForRound(rows: ReviewTask[] | undefined, round:number, closed:boolean) {
  const matches = rows?.filter(t => t.escalation && t.round === round);
  if (matches?.length !== 1) return;
  const task = matches[0]!;
  const progress = task.progress;
  if (!progress || (progress.merged >= progress.required) !== closed) return;
  return {id:task.id,submitted:task.submitted,...progress};
}

import type { ApiSnapshot, SnapshotLease } from "@sphincs/checker";
import type { FindingRow } from "./data.ts";
import { recordNotes } from "./review-events.ts";
import type { indexReviewTasks } from "./review-tasks.ts";

type Lease = Pick<SnapshotLease,"id"|"task"|"holder"|"issued_at"|"kind"|"state">;
type Archived = NonNullable<ApiSnapshot["archived_review_links"]>[number];
type RecordLink = {id:string; reviewer:number; verdict:string; status:string};

// Reconcile the public snapshot and the repository at build time. Never use
// a login, task title or the fact that a task has submissions to infer a vote.
export function reviewTaskEvidence(groups:ReturnType<typeof indexReviewTasks>, claims:FindingRow[],
  leases:Lease[], archived:Archived[], now:Date, days:number) {
  const sources = new Map<string,(Omit<Archived,"review"> & {review?:string}) | null>();
  const byTask = new Map<string,RecordLink[]>();
  const byReview = new Map<string,string>();
  const used = new Set<string>(), repeated = new Set<string>();
  for (const f of claims) for (const {data:r} of f.bundle?.reviews ?? []) {
    for (const id of [r.id,r.lease]) {
      if (used.has(id)) repeated.add(id);
      used.add(id);
    }
  }
  for (const l of leases) {
    sources.set(l.id, sources.has(l.id) || l.kind !== "finding-review" || l.state !== "fulfilled" ? null :
      {lease:l.id,task:l.task,holder:l.holder,issued_at:l.issued_at});
  }
  for (const l of archived) {
    if (!l || typeof l.lease !== "string") continue;
    sources.set(l.lease,sources.has(l.lease) || !l.review ? null : l);
  }
  for (const f of claims) {
    const rows = groups.get(f.id);
    if (!rows || !f.bundle) continue;
    const tasks = new Map(rows.map(t => [t.id,t]));
    const notes = recordNotes(f,days,now);
    for (const {data:r} of f.bundle.reviews) {
      const l = sources.get(r.lease);
      if (!l || repeated.has(r.id) || repeated.has(r.lease) || (l.review && l.review !== r.id) ||
          r.subject !== f.id || !Number.isSafeInteger(l.holder) || l.holder < 1 ||
          r.authors?.[0] !== l.holder || typeof l.issued_at !== "string") continue;
      const task = tasks.get(l.task);
      const issued = Date.parse(l.issued_at), created = Date.parse(r.created);
      if (!task || task.round !== r.review_round || !(issued <= now.getTime() && created <= now.getTime() &&
          Math.floor(issued/86400000) <= Math.floor(created/86400000))) continue;
      const links = byTask.get(task.id) ?? [];
      links.push({id:r.id,reviewer:l.holder,verdict:r.verdict,status:notes.get(r.id)!});
      byTask.set(task.id,links);
      byReview.set(r.id,task.id);
    }
  }
  return {byTask,byReview};
}

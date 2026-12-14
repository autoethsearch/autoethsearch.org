import { deriveFinding, type DeriveContext, type FindingBundle, type FindingOutcome, type SnapshotLease, type SnapshotTaskLive } from "@sphincs/checker";
import { activeAt, deadline } from "./fleet.ts";

type Link = { finding: string; round?: number; escalation: boolean };
type Lease = Pick<SnapshotLease,"id"|"task"|"kind"|"state"|"issued_at"|"expires_at"|"hard_deadline">;
type Task = Pick<SnapshotTaskLive,"id"|"finding_review">;
const findingId = /^FND-\d+$/;

export function indexReviewAssignments(tasks: Task[], leases: Lease[], now: number,
  legacyTargets: Map<string,string>) {
  const links = new Map<string,NonNullable<Task["finding_review"]>>();
  const seen = new Set<string>(), ambiguous = new Set<string>();
  for (const {id,finding_review:review} of tasks) {
    if (seen.has(id)) ambiguous.add(id);
    seen.add(id);
    if (review === undefined) continue;
    if (review && typeof review.finding === "string" && findingId.test(review.finding) &&
        Number.isSafeInteger(review.round) && review.round > 0 && typeof review.escalation === "boolean") {
      links.set(id,review);
    } else ambiguous.add(id);
  }
  for (const id of ambiguous) links.delete(id);
  function targetFor(task:string):Link | null {
    if (ambiguous.has(task)) return null;
    const legacy = findingId.test(task) ? task : legacyTargets.get(task);
    return links.get(task) ?? (legacy ? {finding:legacy,escalation:false} : null);
  }
  const waiting = new Map<string,number>();
  const overdue = new Map<string,number>();
  const uncertainTiming = new Set<string>();
  const byFinding = new Map<string,Lease[]>();
  const byLease = new Map<string,Link>();
  const reviews = leases.filter(l => l.kind === "finding-review" && l.state === "active");
  let unlinked = 0;
  for (const l of reviews) {
    // Older builds used the finding ID directly or a repository task with a finding target.
    const link = targetFor(l.task);
    if (!link) { unlinked++; continue; }
    byLease.set(l.id,link);
    if (!Number.isFinite(Date.parse(l.issued_at)) || !Number.isFinite(deadline(l))) uncertainTiming.add(link.finding);
    // Mirror api/src/tasks.ts deriveCtx. Only the exact initial subject holds the
    // barrier, even if the lease deadline passed before the state was updated.
    if (!link.escalation) {
      waiting.set(link.finding,(waiting.get(link.finding) ?? 0)+1);
      if (Date.parse(l.issued_at) <= now && deadline(l) <= now) {
        overdue.set(link.finding,(overdue.get(link.finding) ?? 0)+1);
      }
    }
  }
  // The public roster and deadline list show only work still active at publication.
  for (const l of activeAt(reviews,now)) {
    const link = byLease.get(l.id);
    if (!link) continue;
    const items = byFinding.get(link.finding) ?? [];
    items.push(l);
    byFinding.set(link.finding,items);
  }
  for (const items of byFinding.values()) items.sort((a,b) => deadline(a)-deadline(b));
  // The checker can still wait on an initial lease from another round.
  // Describe published deadlines separately without changing that barrier.
  function stages(finding:string, current?:number) {
    const groups = new Map<string,{round?:number; escalation:boolean; count:number; next:Lease}>();
    let currentCount = 0, otherCount = 0, unknownCount = 0;
    for (const lease of byFinding.get(finding) ?? []) {
      const {round,escalation} = byLease.get(lease.id)!;
      if (round === undefined || current === undefined) unknownCount++;
      else if (round === current) currentCount++;
      else otherCount++;
      const key = String(round) + "-" + escalation;
      const group = groups.get(key);
      // byFinding is already ordered by the earlier of expiry and hard deadline.
      if (group) group.count++;
      else groups.set(key,{round,escalation,count:1,next:lease});
    }
    const rows = [...groups.values()];
    if (current !== undefined) rows.sort((a,b) => Number(b.round === current) - Number(a.round === current));
    return {rows,currentCount,otherCount,unknownCount,uncertainTiming:uncertainTiming.has(finding)};
  }
  // In evaluateRound only step 1 returns in-review with an initial lease.
  // A later model decision, escalation or maintainer action can supersede it.
  function initialWait(outcome?:Pick<FindingOutcome,"id"|"state">) {
    if (outcome?.state !== "in-review") return;
    const total = waiting.get(outcome.id);
    if (total) return {total,overdue:overdue.get(outcome.id) ?? 0};
  }
  return {byFinding,byLease,stages,links,targetFor,unlinked,initialWait,activeReviewLeases:(id:string) => waiting.get(id) ?? 0};
}

// Only flag an incomplete snapshot if linking a missing lease to this finding
// could change the checker's result. Never publish the hypothetical as a decision.
export function reviewLinkMatters(bundle: FindingBundle, observed: FindingOutcome, ctx: DeriveContext) {
  if (ctx.activeReviewLeases?.(observed.id)) return false;
  const waiting = deriveFinding(bundle, {...ctx,activeReviewLeases:() => 1});
  return waiting.state !== observed.state || waiting.verified_severity !== observed.verified_severity ||
    waiting.duplicate_of !== observed.duplicate_of || waiting.designation?.applied !== observed.designation?.applied;
}

// A pending claim has one next stage. An old lease or an initial review
// cannot establish that an escalation reviewer is currently assigned.
export const pendingLabels = {
  maintainer: "Maintainer decision needed",
  contested: "Escalation not yet opened",
  idle: "No active review at this stage",
  assigned: "Active review at this stage",
  unknown: "Assignment status unclear",
} as const;
export type PendingStage = keyof typeof pendingLabels;

export function pendingStage(state:FindingOutcome["state"], round:number | undefined,
  stages:ReturnType<ReturnType<typeof indexReviewAssignments>["stages"]>,
  incompleteAssignments:boolean): PendingStage {
  if (state === "maintainer-decision") return "maintainer";
  if (state === "contested") return "contested";
  if (!round || round < 1 || !Number.isSafeInteger(round)) return "unknown";
  const escalation = state === "escalated-review";
  if (stages.rows.some(row => row.round === round && row.escalation === escalation)) return "assigned";
  if (incompleteAssignments || stages.unknownCount || stages.uncertainTiming) return "unknown";
  return "idle";
}

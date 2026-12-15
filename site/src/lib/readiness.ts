import { countedNodeReviews, type DeriveContext, type NodeStatus, type RepoContent } from "@sphincs/checker";
import { IN_REVIEW_STATES, reviewGroups } from "./review-basis.ts";
import type { FindingRow } from "./data.ts";

// The caller supplies only the topic's direct public evidence IDs. Keep a
// missing tally separate from a known record with zero eligible votes.
export function nullResultReviews(repo: Pick<RepoContent,"baselineCurrent"|"graveyard"|"reviews">,
  ctx: DeriveContext, status: (id:string) => NodeStatus | null, snapshotMissing: boolean) {
  const negatives = new Map<string, number[] | null>();
  for (const record of repo.graveyard) {
    const {id, baseline, kind} = record.data;
    if (kind !== "null-result" || baseline !== repo.baselineCurrent || !record.data.subject?.startsWith("TASK-")) continue;
    const state = status(id);
    if (state === "deprecated") continue;
    if (!state || snapshotMissing) { negatives.set(id, null); continue; }
    try {
      const { counted } = countedNodeReviews(record, repo.reviews, ctx);
      negatives.set(id, counted.map(r => r.reviewer));
    } catch { negatives.set(id, null); }
  }
  return { negatives, snapshotMissing };
}

export type TopicReviews = ReturnType<typeof nullResultReviews>;

export function progress(rows: FindingRow[], records: ReadonlyMap<string, string> | ReadonlySet<string>,
  reviewed: boolean, reviews?: TopicReviews) {
  const groups = reviewGroups(rows.filter(r => records.has(r.id)));
  const assessed = reviews?.snapshotMissing ? [] : groups.assessed.filter(r => r.outcome);
  const reviewers = new Set(assessed.flatMap(r => (r.outcome?.reviews ?? [])
    .filter(review => review.counted).map(review => review.reviewer)));
  let incomplete = groups.merged.length - assessed.length;
  let known = assessed.length;
  for (const id of records.keys()) {
    const votes = reviews?.negatives.get(id);
    if (votes === undefined) continue;
    if (votes === null) { incomplete++; continue; }
    known++;
    for (const voter of votes) reviewers.add(voter);
  }
  const pending = groups.merged.length && !assessed.length ? null :
    assessed.filter(r => IN_REVIEW_STATES.includes(r.state)).length;
  const next = incomplete ? "Check incomplete reviews" : pending ? "Resolve open findings" : reviewed ? "Read reviewed conclusion" :
    !records.size ? "Collect evidence" : "Request an independent assessment";
  return { reviewers: incomplete && !known ? null : reviewers.size, pending, incomplete, next };
}

export interface Pull {
  number: number;
  owner: string;
  draft: boolean;
  updated: string;
  failed: boolean;
  pending: boolean;
  review: string;
  blocked: boolean;
}

export function queueItems(raw: unknown, now: number) {
  if (!Array.isArray(raw)) return null;
  const rows = raw.slice(0, 100).flatMap((p: Pull) => {
    if (!p || !Number.isSafeInteger(p.number) || p.number < 1 || typeof p.owner !== "string" ||
        !/^[\w-]+(?:\[bot\])?$/.test(p.owner) || typeof p.updated !== "string" || !Number.isFinite(Date.parse(p.updated)) ||
        ![p.failed, p.draft, p.blocked, p.pending].every(f => typeof f === "boolean")) return [];
    const minutes = Math.max(0, Math.floor((now - Date.parse(p.updated)) / 60000));
    const action = p.failed ? "Inspect failed checks" : p.review === "CHANGES_REQUESTED" ? "Address review feedback" :
      p.draft ? "Finish draft" : p.pending ? (minutes >= 30 ? "Inspect delayed checks" : "Wait for checks") :
      p.review === "REVIEW_REQUIRED" ? "Needs independent review" : p.blocked ? "Check merge requirements" : "Verify approval and queue";
    return [{ number: p.number, owner: p.owner, draft:p.draft, action, minutes,
      rank: p.failed || (p.pending && minutes >= 30) ? 0 : p.draft ? 2 : 1 }];
  }).sort((a, b) => a.rank - b.rank || b.minutes - a.minutes);
  return raw.length && !rows.length ? null : rows;
}

// Do not present partial counts or ambiguous links as a complete snapshot.
export function publishedQueue(raw:unknown,now:number) {
  const rows = queueItems(raw,now);
  if (!rows || !Array.isArray(raw) || rows.length !== Math.min(raw.length,100)) return null;
  return new Set(rows.map(r => r.number)).size === rows.length ? rows : null;
}

type QueueRow = NonNullable<ReturnType<typeof queueItems>>[number];
type Claim = {id:string; state:string; pr:number; pr_url:string; author_login:string};

// Join only on a canonical repository receipt and the same public account.
// More than one finding may share a pull request.
export function linkIntake(claims:readonly Claim[], pulls:readonly QueueRow[], repo:string) {
  const byNumber = new Map(pulls.map(p => [p.number,p]));
  const claimsByPull = new Map<number,string[]>();
  const pullByClaim = new Map<string,QueueRow>();
  for (const claim of claims) {
    if (claim.state !== "intake" || claim.pr_url !== repo + "/pull/" + claim.pr) continue;
    const pull = byNumber.get(claim.pr);
    if (!pull || pull.owner.toLowerCase() !== claim.author_login.toLowerCase()) continue;
    const ids = claimsByPull.get(claim.pr) ?? [];
    ids.push(claim.id);
    claimsByPull.set(claim.pr,ids);
    pullByClaim.set(claim.id,pull);
  }
  return {claimsByPull,pullByClaim};
}

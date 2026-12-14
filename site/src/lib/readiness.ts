import type { FindingRow } from "./data.ts";

export function progress(rows: FindingRow[], records: Map<string, string>, reviewed: boolean) {
  const relevant = rows.filter(r => records.has(r.id) && r.source === "repo");
  const reviewers = new Set(relevant.flatMap(r => (r.outcome?.reviews ?? [])
    .filter(review => review.counted).map(review => review.reviewer)));
  const pending = relevant.filter(r => ["in-review", "contested", "reopened", "escalated-review", "maintainer-decision"].includes(r.state)).length;
  const next = pending ? "Resolve open findings" : reviewed ? "Read reviewed conclusion" :
    !records.size ? "Collect evidence" : "Request an independent assessment";
  return { reviewers: reviewers.size, pending, next };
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
  return raw.slice(0, 100).flatMap((p: Pull) => {
    if (!p || !Number.isSafeInteger(p.number) || p.number < 1 || typeof p.owner !== "string" ||
        !/^[\w-]+(?:\[bot\])?$/.test(p.owner) || typeof p.updated !== "string" || !Number.isFinite(Date.parse(p.updated)) ||
        ![p.failed, p.draft, p.blocked, p.pending].every(f => typeof f === "boolean")) return [];
    const minutes = Math.max(0, Math.floor((now - Date.parse(p.updated)) / 60000));
    const action = p.failed ? "Inspect failed checks" : p.review === "CHANGES_REQUESTED" ? "Address review feedback" :
      p.draft ? "Finish draft" : p.pending ? (minutes >= 30 ? "Inspect delayed checks" : "Wait for checks") :
      p.review === "REVIEW_REQUIRED" ? "Needs independent review" : p.blocked ? "Check merge requirements" : "Verify approval and queue";
    return [{ number: p.number, owner: p.owner, action, minutes,
      rank: p.failed || (p.pending && minutes >= 30) ? 0 : p.draft ? 2 : 1 }];
  }).sort((a, b) => a.rank - b.rank || b.minutes - a.minutes);
}

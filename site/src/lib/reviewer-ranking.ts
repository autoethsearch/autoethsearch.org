import type { CountedReview, FindingOutcome } from "@sphincs/checker";

export type MatchResult = "matched" | "mismatched" | "pending" | "not-counted";
type Review = Pick<CountedReview, "id" | "counted" | "reviewer" | "verdict" | "duplicate_of" | "created" | "reason">;
type Outcome = Pick<FindingOutcome, "id" | "state" | "duplicate_of"> & { reviews: Review[] };
type Stats = { id: number; decided: number; matched: number; pending: number; excluded: number };

function match(outcome: Outcome, review: Review, uncertain: boolean): MatchResult {
  if (!review.counted) return "not-counted";
  if (uncertain) return "pending";
  const v = review.verdict;
  if (outcome.state === "accepted") return v === "valid" || v === "valid-narrower" ? "matched" : "mismatched";
  if (outcome.state === "refuted") return ["invalid", "not-reproducible", "out-of-scope"].includes(v) ? "matched" : "mismatched";
  if (outcome.state === "duplicate" && outcome.duplicate_of) {
    return v === "duplicate-of" && review.duplicate_of === outcome.duplicate_of ? "matched" : "mismatched";
  }
  return "pending";
}

// Use the checker's reviewer ID and counted flag. Neither additional authors
// nor object reviews add votes to the finding match-rate board.
export function reviewIndex(outcomes: Iterable<Outcome>, uncertain: ReadonlySet<string>) {
  const results = new Map<string, Map<string, MatchResult>>();
  const entries = [];
  const votes = new Map<string, Map<string, Review>>();
  for (const outcome of outcomes) {
    const byReview = new Map<string, MatchResult>();
    results.set(outcome.id, byReview);
    votes.set(outcome.id, new Map(outcome.reviews.map(r => [r.id, r])));
    for (const review of outcome.reviews) {
      const result = match(outcome, review, uncertain.has(outcome.id));
      byReview.set(review.id, result);
      if (review.reviewer > 0) entries.push({ id:review.reviewer, at:Date.parse(review.created ?? ""), result });
    }
  }
  return { results, entries, votes };
}

export function inReviewPeriod(at:number, now:number, days:number | null) {
  return at <= now && (days === null || at >= now - days * 86400000);
}

export function reviewRecord(index:ReturnType<typeof reviewIndex>, subject:string, review:string, person:number, now:number) {
  const vote = index.votes.get(subject)?.get(review);
  const result = index.results.get(subject)?.get(review);
  if (!vote || !result) return { label:"Not evaluated" };
  if (vote.reviewer !== person) return { label:"Coauthor · no separate vote" };
  const at = Date.parse(vote.created ?? "");
  if (!inReviewPeriod(at,now,null)) return { label:"Outside ranking dates" };
  const label = result === "not-counted" ? "Excluded · " + (vote.reason ?? "review rule").replaceAll("-", " ") : result;
  return { label, at, result };
}

export function reviewerWindow(entries: ReturnType<typeof reviewIndex>["entries"], now:number, days:number | null,
  minimum:number, eligible:(id:number) => boolean) {
  const stats = new Map<number, Stats>();
  for (const { id, at, result } of entries) {
    if (!inReviewPeriod(at,now,days)) continue;
    const row = stats.get(id) ?? { id, decided:0, matched:0, pending:0, excluded:0 };
    if (result === "pending") row.pending++;
    else if (result === "not-counted") row.excluded++;
    else {
      row.decided++;
      if (result === "matched") row.matched++;
    }
    stats.set(id, row);
  }
  const rows = [...stats.values()].filter(r => r.decided >= minimum && eligible(r.id))
    .map(r => ({ ...r, rate:r.matched/r.decided }))
    .sort((a,b) => b.rate - a.rate || b.decided - a.decided || a.id - b.id);
  const ranks = new Map(rows.map((row,i) => [row.id,i+1]));
  return { stats, rows, ranks };
}

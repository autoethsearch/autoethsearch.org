import { idPages } from "./id-pages.ts";
import { followUps, repo } from "./data.ts";
import { publishedClaims } from "./review-task-index.ts";
import { reviewBasis, reviewGap, reviewerCount } from "./review-basis.ts";

// Only include merged records with a published evidence page. Never embed
// intake text or treat a provisional tally as a decision.
const evidence = publishedClaims.flatMap(f => {
  const baseline = f.bundle?.finding.data.baseline;
  if (!baseline || !f.outcome) return [];
  const gap = reviewGap(f);
  const basis = gap ? null : reviewBasis(f);
  return [[f.id, {baseline, round:f.reviewUnavailable ? null : f.outcome.review_round,
    gap, state:gap ? null : f.state, reviewers:gap ? null : reviewerCount(f),
    decision:basis && basis.anchor !== "quorum-h" ? [basis.anchor,basis.label] : null} ] as const];
});

export const claims = idPages(evidence,row => row[0],64);
export const definitions = idPages(repo.tasks.map(t => t.data.id),id => id,512);
export const questions = idPages(followUps.map(q => q.id),id => id,512);

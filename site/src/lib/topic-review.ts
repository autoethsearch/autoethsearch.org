import type { FindingRow } from "./data.ts";
import { plural } from "./format.ts";
import { progress } from "./readiness.ts";

export const reviewStages = {
  waiting: "No linked records",
  evidence: "Evidence filed",
  votes: "Counted votes",
  reviewed: "Reviewed answer",
  incomplete: "Incomplete reviews",
};

// A vote on a finding never resolves the broader research question.
// Show gaps first, even if a separate reviewed answer has been published.
export function topicReview(rows: FindingRow[], ids: Set<string>, reviewed: boolean) {
  const { reviewers, pending, incomplete, next } = progress(rows,ids,reviewed);
  const stage: keyof typeof reviewStages = incomplete ? "incomplete" : reviewed ? "reviewed" :
    reviewers ? "votes" : ids.size ? "evidence" : "waiting";
  const summary = [
    plural(ids.size,"record"),
    incomplete && plural(incomplete,"finding") + " with incomplete reviews",
    reviewers !== null && ids.size && plural(reviewers,"counted reviewer"),
    pending !== null && pending && plural(pending,"unresolved finding"),
  ].filter(Boolean).join(" · ");
  return {stage, summary, next, incomplete} as const;
}

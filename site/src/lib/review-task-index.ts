import { reviewTaskEvidence } from "./review-task-evidence.ts";
import { buildNow, policy, findings, reviewAssignments, snapshot } from "./data.ts";
import { indexReviewTasks, publicReviewFindings } from "./review-tasks.ts";

export const publishedClaims = publicReviewFindings(findings,snapshot.intake);
export const reviewTasks = indexReviewTasks(snapshot.tasks,reviewAssignments,new Set(publishedClaims.map(f => f.id)));
export const taskEvidence = reviewTaskEvidence(reviewTasks,publishedClaims,snapshot.leases,
  snapshot.archived_review_links ?? [],buildNow,policy.quorum.appeal_window_days ?? 14);

import { countedNodeReviews, mainPinCommit, type CountedReview } from "@sphincs/checker";
import { nextStep, recommendation, type Evidence } from "@sphincs/checker/agenda";
import { answers } from "./assessment.ts";
import { activeBaselinePins, deriveCtx, findings, nodeStatus, repo, snapshotMissing, type NodeEntry } from "./data.ts";
import { mapTopics, recordsFor } from "./map-records.ts";
import { reviewGap, standardSupport } from "./review-basis.ts";

const byFinding = new Map(findings.filter(f => f.source === "repo").map(f => [f.id, f]));
const negatives = new Map(repo.graveyard.filter(g => g.data.kind === "null-result").map(g => [g.data.id, g]));

export function voteSummary(votes: CountedReview[]) {
  const valid = votes.filter(v => v.counted);
  const reviewers = new Set(valid.map(v => v.reviewer)).size;
  const support = valid.filter(v => v.verdict === "valid" || v.verdict === "valid-narrower").length;
  const refute = valid.filter(v => ["invalid","not-reproducible","out-of-scope"].includes(v.verdict)).length;
  return { reviewers, support, refute, split: support > 0 && refute > 0 };
}

// Only direct, public, current-revision records can drive the agenda. A cited
// file, a model designation or a completed lease never substitutes for votes.
function assessment({id, path}: NodeEntry): Evidence {
  const missing = {id, path, state: "unavailable", reviewers: 0, split: false, verified: false};
  if (snapshotMissing) return missing;
  const finding = byFinding.get(id);
  if (finding) {
    if (!finding.outcome || reviewGap(finding)) return missing;
    const {reviewers, support, refute, split} = voteSummary(finding.outcome.reviews);
    const verified = !split && reviewers >= 2 && (
      (finding.state === "accepted" && support >= 2 && standardSupport(finding)?.short === false) ||
      (finding.state === "refuted" && refute >= Math.max(2, finding.outcome.quorum_needed)));
    return {id, path, state:finding.state, reviewers, split, verified};
  }
  const record = negatives.get(id);
  if (!record) return missing;
  const state = nodeStatus(id);
  if (!state) return missing;
  const {counted} = countedNodeReviews(record, repo.reviews, deriveCtx);
  const {reviewers, support, refute, split} = voteSummary(counted);
  const verified = !split && reviewers >= 2 && (
    (state === "accepted" && support >= 2) || (state === "rejected" && refute >= 2));
  return {id, path, state, reviewers, split, verified};
}

const baseline = repo.baselineCurrent;
const upstream = mainPinCommit(baseline, activeBaselinePins().map(p => p.data));
const sha = process.env.GITHUB_SHA ?? "";
const revision = /^[a-f0-9]{40}$/.test(sha) ? sha : null;
export const agenda = {
  baseline, upstream, revision,
  topics: mapTopics.flatMap(({task, id, label, title}, index) => {
    if (!task) return [];
    const evidence = recordsFor(id).filter(n => n.type === "finding" ||
      (negatives.has(n.id) && nodeStatus(n.id) !== "deprecated")).map(assessment);
    const answer = answers.get(id);
    const current = !!answer && evidence.every(e => answer.evidence.includes(e.id));
    const stage: ReturnType<typeof nextStep> = upstream ? nextStep(evidence, current) : "check";
    return [{id, label, title, stage, ...recommendation(index, stage), evidence} as const];
  }),
};

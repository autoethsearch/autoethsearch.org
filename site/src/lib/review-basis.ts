import { designationAdvisory, SEVERITIES, type FindingState } from "@sphincs/checker";
import { plural } from "./format.ts";
import type { FindingRow, SiteDesignation } from "./data.ts";

// Separate snapshot limitations from the checker's state. The record and state
// facets still show the derived result with its caveat.
export function reviewGap(f: FindingRow) {
  if (f.reviewUnavailable) return "Review tally unavailable";
  if (f.uncertainReviewLink) return "Incomplete review links";
  return null;
}

export function reviewGroups(rows: FindingRow[]) {
  const merged = rows.filter(f => f.source === "repo");
  const incomplete = merged.filter(f => reviewGap(f));
  const assessed = merged.filter(f => !reviewGap(f));
  return { merged, incomplete, assessed };
}

export const IN_REVIEW_STATES: FindingState[] = ["in-review", "contested", "escalated-review", "maintainer-decision", "reopened"];

export const coverageLabels = {
  "accepted-counted": "Accepted with counted votes",
  "accepted-none": "Accepted without counted votes",
  "pending-counted": "Pending with counted votes",
  "pending-none": "Pending without counted votes",
  "priority": "Pending high or critical claims with support",
};

// An excluded review or an automatic decision never adds a participant vote.
// The priority list is a subset, not an additional category in the totals.
export function reviewCoverage(f: FindingRow): (keyof typeof coverageLabels)[] {
  if (f.source !== "repo" || reviewGap(f) || !f.outcome) return [];
  const counted = f.outcome.reviews.some(r => r.counted);
  if (f.state === "accepted") return [counted ? "accepted-counted" : "accepted-none"];
  if (!IN_REVIEW_STATES.includes(f.state)) return [];
  if (!counted) return ["pending-none"];
  return (f.claimed === "high" || f.claimed === "critical") && f.outcome.support >= 1
    ? ["pending-counted","priority"] : ["pending-counted"];
}

export const decisionSources = {
  reviews: "Counted reviews",
  maintainer: "Maintainer decision",
  automatic: "Automatic review",
};

export type DecisionSource = keyof typeof decisionSources;
type Basis = { source: DecisionSource; label: string; anchor: string };

// Explain the checker's current result. A designation may have applied before a
// later decision, and a reopening decision can survive into the next round.
export function reviewBasis(f: FindingRow): Basis | null {
  const o = f.outcome;
  if (!o || !["accepted", "duplicate", "refuted"].includes(f.state)) return null;
  const decision = f.bundle?.decisions.find(d => d.data.id === o.decided_by)?.data;
  if (decision && decision.outcome === f.state) {
    return { source: "maintainer", label: "Maintainer decision " + decision.id, anchor: decision.id };
  }
  if (o.designation?.applied) {
    return {
      source: "automatic",
      label: o.designation.confirmed ? "Automatic review confirmed by a maintainer" : "Automatic review",
      anchor: "auto-h-" + f.id,
    };
  }
  return { source: "reviews", label: "Counted reviews", anchor: "quorum-h" };
}

export function reviewerCount(f: FindingRow) {
  return new Set(f.outcome?.reviews.filter(r => r.counted).map(r => r.reviewer)).size;
}

// Only order pending decisions. Dates describe the original report, which
// can predate a reopening. Never turn a missing tally into zero votes.
export function pendingReviews(awaiting: FindingRow[]) {
  const rows = awaiting.map(f => ({
    f, votes: f.outcome && !reviewGap(f) ? reviewerCount(f) : null,
    reported: Date.parse(f.created),
  }));
  const last = Number.POSITIVE_INFINITY;
  const date = (n:number) => Number.isFinite(n) ? n : last;
  rows.sort((a,b) => (a.votes ?? last) - (b.votes ?? last) ||
    date(a.reported) - date(b.reported) || a.f.id.localeCompare(b.f.id));
  const counts = new Map(rows.map(({f,votes}) => [f.id,votes]));
  return {ordered:rows.map(r => r.f), counts, zero:rows.filter(r => r.votes === 0).length};
}

export function proofFlags(d: SiteDesignation) {
  return { proof_related: d.proof_related === true, prover_verified: !!d.prover_verification };
}

// This describes the model's own assessment, independent of the current result.
export function automaticState(d: SiteDesignation, overturned = false) {
  if (designationAdvisory(proofFlags(d)) || (d.advisory === true && !d.prover_verification)) return "advisory";
  if (overturned) return "overturned";
  if (d.verdict === "needs-info" || (d.kind === "finding" && d.verdict === "duplicate" && !d.duplicate_of)) return "needs information";
  if (d.effect === "provisional" && d.status !== "confirmed") return "provisional";
  return d.status === "confirmed" ? "confirmed" : "decided";
}

// Match checker/src/derive.ts supportAt. This describes counted votes,
// never an alternative quorum calculation or a new decision.
function supportAt(f: FindingRow, severity: FindingRow["verified"]) {
  if (!severity || !f.outcome || f.reviewUnavailable) return null;
  const rank = SEVERITIES.indexOf(severity);
  if (rank < 0) return null;
  const count = f.outcome.reviews.filter(r => r.counted &&
    (r.verdict === "valid" || r.verdict === "valid-narrower") &&
    SEVERITIES.indexOf(r.level ?? "informational") >= rank).length;
  return {count, label: count ? count + " supporting at " + severity + " or above" :
    "No counted support at " + severity + " or above"};
}

export function severitySupport(f: FindingRow) {
  return f.state === "accepted" ? supportAt(f, f.verified) : null;
}

// A reference for the current round, including any echo adjustment from the
// checker. Never use this comparison to decide a finding or infer votes still due.
export function standardSupport(f: FindingRow) {
  const o = f.outcome;
  if (!o || reviewGap(f) || (f.state !== "accepted" && f.state !== "in-review")) return null;
  const severity = f.state === "accepted" ? f.verified : f.claimed;
  const support = supportAt(f, severity);
  const required = o.quorum_needed;
  if (!severity || !support || !Number.isSafeInteger(required) || required < 1) return null;
  const missingExpert = o.badge_needed && !o.badge_met;
  const short = support.count < required || missingExpert;
  const expert = o.badge_needed ? (missingExpert ? "Required expert support missing" : "Required expert support present") : null;
  const label = support.count + " supporting at " + severity + " or above · Standard quorum " + required;
  return {count:support.count, required, severity, expert, short, label};
}

// deriveFinding compares review creation dates to an inclusive UTC date.
// Confirmation does not restart this window. This is a snapshot observation.
export function automaticWindow(f: FindingRow, days: number, asOf: Date) {
  const outcome = f.outcome;
  const d = outcome?.designation;
  if (!outcome || !d || f.reviewUnavailable || reviewBasis(f)?.source !== "automatic") return null;
  const start = Date.parse(d.at);
  const end = new Date(start + days * 86400000);
  if (!(start <= asOf.getTime()) || !Number.isSafeInteger(days) || days < 0 || !Number.isFinite(end.getTime())) return null;
  const cutoff = end.toISOString().slice(0,10);
  const past = asOf.toISOString().slice(0,10) > cutoff;
  const later = outcome.reviews.filter(r => r.counted && (r.created ?? "").slice(0,10) > cutoff).map(r => r.id);
  const timing = later.length ? "Round totals include " + plural(later.length, "review") + " after the cutoff" : null;
  return {cutoff, past, later, timing, label:"Model review cutoff · " + cutoff + " UTC · " +
    (past ? "Passed at publication" : "Open at publication")};
}

// Keep each decision in one queue row, even when an accepted finding also
// appears in the deadline filter. Never infer a decision from model advice.
export function openModelReviews(rows: FindingRow[], days: number, asOf: Date) {
  const deadlines = new Map<string,string>();
  for (const f of rows) {
    if (f.source !== "repo" || reviewGap(f)) continue;
    const window = automaticWindow(f,days,asOf);
    if (window && !window.past) deadlines.set(f.id,window.cutoff);
  }
  const ordered = rows.filter(f => deadlines.has(f.id)).sort((a,b) =>
    deadlines.get(a.id)!.localeCompare(deadlines.get(b.id)!) || a.id.localeCompare(b.id));
  return { deadlines, ordered };
}

// A decision and the current round's votes are independent dimensions.
// These filters may overlap. Only the checker classifies individual verdicts.
export const voteLabels = {
  support: "Supporting votes",
  refute: "Refuting votes",
  duplicate: "Duplicate votes",
  split: "Both support and refutation",
  mixed: "Mixed votes or different duplicate targets",
  targets: "Different duplicate targets",
  none: "No counted votes",
  opposed: "Accepted with refuting votes",
  below: "Accepted without support at the verified severity",
  shortfall: "Accepted below standard quorum or without required expert support",
} as const;

export function voteSummary(f: FindingRow) {
  const o = f.outcome;
  if (!o || f.reviewUnavailable) return null;
  const targets = Object.values(o.duplicate).filter(n => n > 0);
  const duplicate = targets.reduce((sum,n) => sum+n,0);
  const filters: (keyof typeof voteLabels)[] = [];
  if (o.support) filters.push("support");
  if (o.refute) filters.push("refute");
  if (duplicate) filters.push("duplicate");
  if (o.support && o.refute) filters.push("split");
  // A descriptive comparison only. The checker separately considers quorum,
  // initial review leases and escalation before assigning a state.
  if (Number(o.support > 0) + Number(o.refute > 0) + targets.length > 1) filters.push("mixed");
  if (targets.length > 1) filters.push("targets");
  const count = reviewerCount(f);
  if (!count) filters.push("none");
  if (f.state === "accepted" && o.refute) filters.push("opposed");
  if (severitySupport(f)?.count === 0) filters.push("below");
  if (f.state === "accepted" && standardSupport(f)?.short) filters.push("shortfall");
  const label = count === 0 ? voteLabels.none : [
    o.support + " supporting", o.refute + " refuting",
    ...(duplicate ? [duplicate + " duplicate" + (targets.length > 1 ? " across " + targets.length + " targets" : "")] : []),
  ].join(" · ");
  return {filters, label, count};
}

// A record's creation is the event. The current assessment can change later.
// Keep this separate from historical audit entries, including past verdicts.
export function findingActivity(f: FindingRow, now: number, confirmedAt?: string | null) {
  const gap = reviewGap(f);
  const support = severitySupport(f);
  const basis = reviewBasis(f);
  const votes = voteSummary(f);
  const detail = gap ?? [
    "Current state · " + f.state,
    basis?.label,
    f.outcome?.designation?.overturned ? "Counted reviews overturned the automatic verdict" : null,
    votes?.label,
    support && support.count !== f.outcome?.support ? support.label : null,
  ].filter(Boolean).join(" · ");
  let latest = Date.parse(f.created);
  const consider = (value:unknown) => {
    if (typeof value !== "string") return;
    const time = Date.parse(value);
    if (time > latest && time <= now) latest = time;
  };
  consider(f.bundle?.finding.data.updated);
  consider(f.bundle?.withdrawal?.data.created);
  consider(f.outcome?.designation?.at);
  consider(confirmedAt);
  for (const decision of f.bundle?.decisions ?? []) consider(decision.data.created);
  for (const review of f.outcome?.reviews ?? []) if (review.counted) consider(review.created);
  return {
    detail,
    anchor:gap ? undefined : basis?.anchor,
    updated:Number.isFinite(latest) ? new Date(latest).toISOString() : f.created,
  };
}

// Read-only prompts for checking an acceptance. The outcome and independence
// decisions come from the checker, including for automatic or escalated cases.
export function acceptanceChecks(f: FindingRow) {
  const o = f.outcome;
  if (f.source !== "repo" || f.state !== "accepted" || !o || reviewGap(f)) return [];
  const reasons: string[] = [];
  if (o.refute) reasons.push(plural(o.refute,"refuting vote"));
  const duplicate = Object.values(o.duplicate).reduce((sum,n) => sum+n,0);
  if (duplicate) reasons.push(plural(duplicate,"duplicate vote"));
  if (o.rescope_proposed) reasons.push("Narrower scope proposed");
  const support = standardSupport(f);
  if (!reviewerCount(f)) reasons.push("No counted votes");
  else if (!support) reasons.push("Standard support unavailable");
  else if (support.count < support.required) reasons.push("Below standard quorum");
  if (o.badge_needed && !o.badge_met) reasons.push("Required expert support missing");
  return reasons;
}

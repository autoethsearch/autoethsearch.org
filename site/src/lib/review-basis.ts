import { designationAdvisory } from "@sphincs/checker";
import type { FindingRow, SiteDesignation } from "./data.ts";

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

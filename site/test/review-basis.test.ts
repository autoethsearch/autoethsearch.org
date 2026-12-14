import { expect, it } from "vitest";
import type { FindingRow, SiteDesignation } from "../src/lib/data.ts";
import { automaticState, reviewBasis, reviewerCount } from "../src/lib/review-basis.ts";

function record(decision?: string, applied = true, confirmed = false) {
  return {
    id: "FND-000099", state: "accepted",
    bundle: { decisions: decision ? [{ data: { id: "DEC-000009", outcome: decision } }] : [] },
    outcome: {
      decided_by: decision && "DEC-000009", designation: { applied, confirmed },
      reviews: [{ reviewer: 3, counted: true }, { reviewer: 3, counted: true }, { reviewer: 7, counted: false }],
    },
  } as unknown as FindingRow;
}

it("attributes the result to the current decision, even if a model previously applied", () => {
  expect(reviewBasis(record("accepted"))).toMatchObject({ source: "maintainer", anchor: "DEC-000009" });
  expect(reviewBasis(record("reopened"))).toMatchObject({ source: "automatic", anchor: "auto-h-FND-000099" });
  expect(reviewBasis(record(undefined, true, true))?.label).toContain("confirmed by a maintainer");
  expect(reviewBasis(record(undefined, false))?.source).toBe("reviews");
  expect(reviewBasis({ ...record(), state: "withdrawn" })).toBeNull();
  expect(reviewerCount(record())).toBe(1);
});

it("keeps automatic acceptance with no counted votes distinct from a review decision", () => {
  const f = record();
  f.outcome!.reviews = [];
  expect(reviewerCount(f)).toBe(0);
  expect(reviewBasis(f)?.label).toBe("Automatic review");
});

it("separates advice, requests for evidence, pending confirmation and overturned verdicts", () => {
  const d = { verdict: "valid", kind: "finding", effect: "decides", status: "decided" } as SiteDesignation;
  expect(automaticState(d, true)).toBe("overturned");
  expect(automaticState({ ...d, verdict: "needs-info" })).toBe("needs information");
  expect(automaticState({ ...d, verdict: "duplicate", duplicate_of: null })).toBe("needs information");
  const proof = { ...d, proof_related: true };
  expect(automaticState(proof)).toBe("advisory");
  const verified = { ...proof, prover_verification: { by: "fixture" } };
  expect(automaticState(verified)).toBe("decided");
  expect(automaticState({ ...verified, effect: "provisional", status: "provisional" })).toBe("provisional");
  expect(automaticState({ ...verified, effect: "provisional", status: "confirmed" })).toBe("confirmed");
});

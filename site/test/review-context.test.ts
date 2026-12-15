import { expect, it, vi } from "vitest";
import { deriveFinding } from "@sphincs/checker";
import { deriveCtx, findings, ledgerEntryTrack } from "../src/lib/data.ts";
import { reviewLinkMatters } from "../src/lib/review-assignments.ts";
import { voteSummary } from "../src/lib/review-basis.ts";

vi.mock(import("../src/lib/config.ts"), async original => {
  const config = await original();
  const root = config.REPO_ROOT + "/tests/fixtures";
  return {...config, CONTENT_ROOT:root + "/content", API_SNAPSHOT:root + "/api-snapshot.json"};
});

it("excludes registered conflicts and public implementers before counting a finding's votes", () => {
  const record = findings.find(f => f.id === "FND-000001")!;
  expect(record.state).toBe("accepted");
  expect(record.outcome?.support).toBe(3);
  const bundle = structuredClone(record.bundle!);
  // Isolate the register rule. The original fixture also lists 9000007 as a co-author.
  bundle.finding.data.authors = [9000005];
  for (const [i,id] of [9000007,7000001].entries()) {
    expect(deriveCtx.people(id).conflicted).toBe(true);
    bundle.reviews[i]!.data.authors = [id];
  }
  const outcome = deriveFinding(bundle,deriveCtx);
  expect(outcome.state).not.toBe("accepted");
  expect(outcome.support).toBe(1);
  expect(outcome.reviews.filter(r => r.reason === "conflict-register")).toHaveLength(2);
  expect(voteSummary({...record,state:outcome.state,outcome})?.count).toBe(1);
});

it("checks whether an unlinked initial review could change the published outcome", () => {
  const bundle = structuredClone(findings.find(f => f.id === "FND-000001")!.bundle!);
  const known = deriveFinding(bundle,deriveCtx);
  expect(reviewLinkMatters(bundle,known,deriveCtx)).toBe(false);
  bundle.finding.data.claimed_severity = "high";
  const observed = deriveFinding(bundle,deriveCtx);
  expect(observed.verified_severity).toBe("medium");
  expect(reviewLinkMatters(bundle,observed,deriveCtx)).toBe(true);
  const waiting = {...deriveCtx,activeReviewLeases:() => 1};
  const held = deriveFinding(bundle,waiting);
  expect(held.state).toBe("in-review");
  expect(reviewLinkMatters(bundle,held,waiting)).toBe(false);
});

it("assigns follow-up credit and corrections to Questions even when the ledger names a finding", () => {
  const credit = { seq: 1, person: 123, subject: "FND-000001", event: "follow-up-credit", centipoints: 50, reverses: null };
  const rows = [credit, { ...credit, seq: 2, event: "reversal", centipoints: -50, reverses: 1 },
    { ...credit, seq: 3, event: "reconcile-adjust", centipoints: -20, reverses: 1 }, { ...credit, seq: 4, event: "finding-accepted" }];
  const index = new Map(rows.map((r) => [r.seq, r]));
  expect(rows.map((r) => ledgerEntryTrack(r.seq, index))).toEqual(["questions", "questions", "questions", "findings"]);
});

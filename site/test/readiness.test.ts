import { expect, it } from "vitest";
import { progress, queueItems } from "../src/lib/readiness.ts";
import type { FindingRow } from "../src/lib/data.ts";

it("requires a reviewed conclusion even when there is evidence", () => {
  const records = new Map([["FND-1", "/"]]);
  const item = { id: "FND-1", source: "repo", state: "in-review", outcome: {
    reviews: [{counted: true, reviewer: 2}, {counted: true, reviewer: 2}, {counted: false, reviewer: 1}],
  }} as unknown as FindingRow;
  expect(progress([item], records, false)).toEqual({reviewers: 1, pending: 1, next: "Resolve open findings"});
  expect(progress([], records, false).next).toBe("Request an independent assessment");
  expect(progress([], records, true).next).toBe("Read reviewed conclusion");
  expect(progress([], new Map(), false).next).toBe("Collect evidence");
});
it("puts failures and delays first and ignores malformed rows", () => {
  const p = {number: 1, owner: "octo", draft: false, updated: "2026-01-01T00:00:00Z", failed: false, pending: false, blocked: false, review: "REVIEW_REQUIRED"};
  const result = queueItems([p, {...p, number: 2, failed: true}, {...p, number: 3, pending: true}, null, {number: -3}], Date.parse(p.updated) + 1800000);
  expect(result?.map(r => r.action)).toEqual(["Inspect failed checks", "Inspect delayed checks", "Needs independent review"]);
  expect(queueItems(null, 0)).toBeNull();
});

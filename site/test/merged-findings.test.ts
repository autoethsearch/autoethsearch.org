import { expect, it } from "vitest";
import { mergedPulls } from "../src/lib/merged-findings.ts";

const repository = "https://github.com/example/review";
const receipt = { id: "FND-000001", pr: 81, pr_url: repository + "/pull/81", author: 7 };
const finding = { id: receipt.id, source: "repo", state: "in-review", authors: [5, 7] } as const;
const record = { ...finding, authors: [...finding.authors] };
const snapshot = { intake: [], merged_findings: [receipt] };

it("matches a coauthor by account ID independent of the review decision", () => {
  for (const state of ["in-review", "refuted", "accepted"] as const) {
    expect(mergedPulls(snapshot, [{ ...record, state }], [], repository).get(record.id)).toBe(81);
  }
  expect(mergedPulls({ intake: [] }, [record], [], repository).size).toBe(0);
});

it("suppresses conflicting, ambiguous, missing and redacted links", () => {
  for (const rows of [[receipt, { ...receipt, pr: 82 }], [receipt, { ...receipt, id: "FND-000002" }],
    [{ ...receipt, author: 8 }], [{ ...receipt, pr_url: repository + "/pull/82" }],
    [{ ...receipt, pr: -1, pr_url: repository + "/pull/-1" }]]) {
    expect(mergedPulls({ intake: [], merged_findings: rows }, [record], [], repository).size).toBe(0);
  }
  expect(mergedPulls(snapshot, [record], [{ number: 81 }], repository).size).toBe(0);
  expect(mergedPulls(snapshot, [], [], repository).size).toBe(0);
  expect(mergedPulls(snapshot, [{ ...record, state: "redacted" }], [], repository).size).toBe(0);
  expect(mergedPulls(snapshot, [{ ...record, source: "intake" }], [], repository).size).toBe(0);
  expect(mergedPulls(snapshot, [record], [], repository + "-fork").size).toBe(0);
});

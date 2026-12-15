import { expect, it } from "vitest";
import type { FindingRow } from "../src/lib/data.ts";
import { topicReview } from "../src/lib/topic-review.ts";

const item = (id:string, fields:object = {}) => ({
  id, source:"repo", state:"accepted",
  outcome:{reviews:[{counted:true,reviewer:7},{counted:false,reviewer:8}]}, ...fields,
}) as unknown as FindingRow;
const rows = [item("a"),item("b",{state:"in-review"}),item("c",{reviewUnavailable:true})];

it("separates published work, participant votes and a reviewed answer", () => {
  expect(topicReview(rows,new Set(),false).stage).toBe("waiting");
  expect(topicReview(rows,new Set(["coverage"]),false).stage).toBe("evidence");
  const voted = topicReview(rows,new Set(["a","b"]),false);
  expect(voted.stage).toBe("votes");
  expect(voted.summary).toBe("2 records · 1 counted reviewer · 1 unresolved finding");
  expect(topicReview(rows,new Set(["a","b"]),true).stage).toBe("reviewed");
  expect(topicReview([item("a",{outcome:{reviews:[]}})],new Set(["a"]),false).stage).toBe("evidence");
});

it("flags gaps ahead of answers and never implies an unavailable count is zero", () => {
  const missing = topicReview(rows,new Set(["c"]),true);
  expect(missing.stage).toBe("incomplete");
  expect(missing.summary).toBe("1 record · Review data unavailable");
  const mixed = topicReview(rows,new Set(["a","b","c"]),false);
  expect(mixed.stage).toBe("incomplete");
  expect(mixed.summary).toContain("1 counted reviewer on complete records");
});

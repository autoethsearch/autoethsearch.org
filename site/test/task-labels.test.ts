import { describe, expect, it } from "vitest";
import { publicTaskLabels } from "../src/lib/task-labels.ts";

describe("API-only public task labels", () => {
  const task = { id: "TASK-000021", title: "Review object", kind: "object-review", skill_track: "general", min_tier: "T1", priority: 10 };
  const ids = new Set([task.id]);
  it("only keeps labels for synthetic tasks in this snapshot, never availability or lease data", () => {
    const row = { ...task, synthetic: true, slots: 25, holders: ["example"], active: 3, state: "open" };
    expect(publicTaskLabels([row, { ...row, id: "TASK-000022" }, task], ids)).toEqual([task]);
  });
  it("ignores unavailable, malformed and unsupported labels", () => {
    const row = { ...task, synthetic: true };
    expect(publicTaskLabels([null, {}, { ...row, kind: "invalid" }, { ...row, priority: "1" }], ids)).toEqual([]);
    expect(publicTaskLabels(undefined, ids)).toEqual([]);
  });
});

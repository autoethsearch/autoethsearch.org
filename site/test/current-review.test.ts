import { expect, it } from "vitest";
import { activeBaselinePins, repo, tasks } from "../src/lib/data.ts";
import { focusesFor, mapFiles, mappedRecords, mapTopics } from "../src/lib/map-records.ts";
import { source, sourcePin } from "../src/lib/scheme.ts";
import { SUBJECT_KEYS } from "../src/lib/subject.ts";

// Exercise the repository data with both historical and current pins present.
// Tests using the synthetic R0 site have their own task and source fixtures.
it("binds task search, assessment and map sources to the current review", () => {
  const current = repo.baselineCurrent;
  const pins = activeBaselinePins().map(p => p.data);
  const revision = pins.find(p => p.key === "spec")!;
  expect(pins.map(p => p.key)).toEqual(expect.arrayContaining(SUBJECT_KEYS));
  expect(pins.every(p => p.baseline === current && p.spec_commit === revision.commit)).toBe(true);
  expect(sourcePin("formal/Scheme/Spec.lean")?.id).toBe("PIN-" + current + "-spec");
  expect(mapTopics).toHaveLength(15);
  for (const topic of mapTopics) {
    expect(topic.task?.data?.baseline).toBe(current);
    expect(topic.files.length).toBeGreaterThan(0);
  }
  expect(mapFiles).toContain("evm/src/LeanSphincs.sol");
  for (const file of mapFiles) {
    const pin = pins.find(p => Object.hasOwn(p.paths ?? {},file))!;
    expect(source(file)).toBe("https://github.com/" + pin.repo + "/blob/" + pin.commit + "/" + file);
  }
  for (const task of tasks) {
    if (!task.data?.baseline || task.data.baseline === current) continue;
    expect(task.state).not.toBe("open");
    expect(focusesFor(task.id)).toEqual([]);
  }
  expect(mappedRecords.every(n => n.data.baseline === current)).toBe(true);
});

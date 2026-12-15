import { expect, it } from "vitest";
import type { SnapshotTaskLive } from "@sphincs/checker";
import { indexFollowUpTasks } from "../src/lib/follow-up-tasks.ts";

const subject = "LEAD-auto-FND-000001-1";
const published = new Set([subject]);
const old: SnapshotTaskLive = {
  id: "TASK-900001", state: "stale-baseline", slots: 1, active: 0, fulfilled: 0, holders: [],
  follow_up: { subject, baseline: "R1", targets: ["COD-signer"] },
};
const fresh: SnapshotTaskLive = {
  ...old, id: "TASK-900002", state: "open",
  follow_up: { subject, baseline: "R2", targets: ["COD-signer-r2"] },
};

it("keeps one question with separate current and historical assignments and graph links", () => {
  for (const tasks of [[old, fresh], [fresh, old]]) {
    const { byTask, bySubject } = indexFollowUpTasks(tasks, published, "R2");
    expect(bySubject.size).toBe(1);
    expect(bySubject.get(subject)).toEqual({
      current: { id: fresh.id, state: fresh.state, ...fresh.follow_up },
      history: [{ id: old.id, state: old.state, ...old.follow_up }],
    });
    expect(byTask.get(fresh.id)?.targets).toEqual(["COD-signer-r2"]);
  }
});

it("keeps history without reopening pre-repin assignments when a replacement is missing", () => {
  const { bySubject, byTask } = indexFollowUpTasks([{ ...old, state: "open" }], published, "R2");
  expect(bySubject.get(subject)?.current).toBeUndefined();
  expect(bySubject.get(subject)?.history).toHaveLength(1);
  expect(byTask.get(old.id)?.state).toBe("stale-baseline");
});

it("does not guess at missing, ambiguous or unpublished question links", () => {
  for (const tasks of [
    [{ ...fresh, follow_up: undefined }], [{ ...fresh, flagged: true }], [fresh, fresh],
    [{ ...fresh, follow_up: { ...fresh.follow_up!, subject: "LEAD-auto-FND-000002-1" } }],
    [{ ...fresh, follow_up: { ...fresh.follow_up!, baseline: "../" } }],
    [{ ...fresh, follow_up: { ...fresh.follow_up!, targets: [""] } }],
  ]) {
    expect(indexFollowUpTasks(tasks, published, "R2").bySubject.size).toBe(0);
  }
  const both = indexFollowUpTasks([fresh, { ...fresh, id: "TASK-900003" }], published, "R2");
  expect(both.bySubject.get(subject)?.current).toBeUndefined();
});

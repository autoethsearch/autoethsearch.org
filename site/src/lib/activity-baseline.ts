import type { SnapshotLease } from "@sphincs/checker";
import type { NodeEntry } from "./data.ts";

const revision = (value: unknown) =>
  typeof value === "string" && /^R(0|[1-9]\d*)$/.test(value) ? Number(value.slice(1)) : NaN;

// An event belongs to the revision of its exact record or assigned task.
// Never infer a revision from a date, an ID suffix, or a follow-up's source.
export function activityArchiveLabels(
  current: string,
  records: Iterable<Pick<NodeEntry, "id" | "data">>,
  generated: Iterable<{ id: string; baseline: string }>,
  leases: Pick<SnapshotLease, "id" | "task">[],
) {
  const labels = new Map<string, string>();
  const seen = new Set<string>();
  const active = revision(current);
  if (!Number.isSafeInteger(active)) return labels;
  function add(id: string, label?: string) {
    if (seen.has(id)) labels.delete(id);
    else if (label) labels.set(id, label);
    seen.add(id);
  }
  for (const { id, data } of records) {
    add(id, revision(data.baseline) < active ? `${data.baseline} archive` : undefined);
  }
  for (const { id, baseline } of generated) {
    add(id, revision(baseline) < active ? baseline + " archive" : undefined);
  }
  for (const { id, task } of leases) {
    if (/^LSE-\d+$/.test(id)) add(id, /^(?:TASK|FND)-\d+$/.test(task) ? labels.get(task) : undefined);
  }
  return labels;
}

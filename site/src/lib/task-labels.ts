// The site release may include public task labels alongside the occupancy snapshot.
// Never import state, holders or slot counts from the labels request.
import { SKILL_TRACKS, TASK_KINDS } from "@sphincs/checker";

export interface TaskLabel {
  id: string;
  title: string;
  kind: string;
  skill_track: string;
  min_tier: string;
  priority: number;
}

export function publicTaskLabels(value: unknown, ids: Set<string>): TaskLabel[] {
  if (!Array.isArray(value)) return [];
  const labels: TaskLabel[] = [];
  for (const task of value) {
    if (!task || !ids.has(task.id) || task.synthetic !== true || typeof task.title !== "string" ||
        !task.title.trim() || task.title.length > 512 || !TASK_KINDS.includes(task.kind) ||
        !SKILL_TRACKS.includes(task.skill_track) || !["T0", "T1", "T2", "T3", "E", "M"].includes(task.min_tier) ||
        !Number.isSafeInteger(task.priority)) continue;
    const { id, title, kind, skill_track, min_tier, priority } = task;
    labels.push({ id, title, kind, skill_track, min_tier, priority });
  }
  return labels;
}

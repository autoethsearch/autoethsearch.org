import { LEAD_AUTO_ID, TASK_STATES, type SnapshotTaskLive, type TaskState } from "@sphincs/checker";

type ResearchTask = NonNullable<SnapshotTaskLive["follow_up"]> & { id: string; state: TaskState };
type Research = { current?: ResearchTask; history: ResearchTask[] };

// A baseline change creates a new task, never a new question. Only join an
// explicit API reference to a published question, never a title or a target.
export function indexFollowUpTasks(tasks: SnapshotTaskLive[], published: Set<string>, baseline: string) {
  const bySubject = new Map<string, Research>();
  const byTask = new Map<string, ResearchTask>();
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { id } of tasks) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  for (const t of tasks) {
    const link = t.follow_up;
    if (!link || t.flagged || t.finding_review || duplicates.has(t.id) || !/^TASK-\d+$/.test(t.id) ||
        !LEAD_AUTO_ID.test(link.subject) || !published.has(link.subject) || !/^R\d+$/.test(link.baseline) ||
        !TASK_STATES.includes(t.state) || !Array.isArray(link.targets) ||
        !link.targets.every(id => typeof id === "string" && id.length)) continue;
    // A snapshot taken before the repin cannot reopen an older assignment.
    const state = link.baseline !== baseline && t.state === "open" ? "stale-baseline" : t.state;
    const task = { ...link, id: t.id, state };
    byTask.set(task.id, task);
    const group: Research = bySubject.get(link.subject) ?? { history: [] };
    group.history.push(task);
    bySubject.set(link.subject, group);
  }
  for (const group of bySubject.values()) {
    const candidates = group.history.filter(t => t.baseline === baseline && t.state !== "stale-baseline");
    if (candidates.length === 1) {
      group.current = candidates[0]!;
      group.history = group.history.filter(t => t !== group.current);
    }
    group.history.sort((a,b) => b.id.localeCompare(a.id, "en", { numeric: true }));
  }
  return { byTask, bySubject };
}

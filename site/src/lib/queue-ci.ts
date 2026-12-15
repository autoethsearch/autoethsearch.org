// Merge-group CI is distinct from the gate App. Count workflow reruns and
// re-entries separately. Re-entry can also mean the base branch advanced.
export function queueCI(input: unknown) {
  if (!Array.isArray(input) || input.length > 100) return null;
  const ids = new Set<number>();
  const pulls = new Set<string>();
  let failed = 0, reruns = 0, cancelled = 0, pending = 0;
  for (const row of input) {
    if (!Number.isSafeInteger(row?.id) || row.id <= 0 || ids.has(row.id) ||
        !Number.isSafeInteger(row.run_attempt) || row.run_attempt < 1 || row.run_attempt > 10000 ||
        typeof row.head_branch !== "string") return null;
    const match = /^gh-readonly-queue\/main\/pr-([1-9]\d*)-[a-f0-9]{40}$/.exec(row.head_branch);
    if (!match) return null;
    ids.add(row.id);
    pulls.add(match[1]!);
    reruns += row.run_attempt - 1;
    switch (row.conclusion) {
      case null: pending++; break;
      case "failure": case "timed_out": case "startup_failure": failed++; break;
      case "cancelled": cancelled++; break;
      case "success": case "neutral": case "skipped": case "action_required": case "stale": break;
      default: return null;
    }
  }
  return { runs: ids.size, pulls: pulls.size, repeated: ids.size - pulls.size, reruns, failed, cancelled, pending };
}

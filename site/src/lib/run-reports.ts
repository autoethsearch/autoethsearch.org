import type { SnapshotOrchestratorRun } from "@sphincs/checker";

// Older snapshots contain neither the mode nor per-action outcomes.
type Run = SnapshotOrchestratorRun & { dry_run?: boolean };
export function runMode(run: Run) {
  return run.dry_run === true ? "Dry run" : run.dry_run === false ? "Live run" : "Mode unreported";
}

export function actionLabel(run: Run, action: { status?: string; type: string }) {
  if (run.dry_run === true || action.status === "planned") return "Planned";
  if (action.status === "done") return "Completed";
  if (action.status === "failed") return "Failed";
  return "Outcome unreported";
}

// Reports use #n, full links or planned:branch. Only a concrete pull number in
// this repository is evidence of a PR, and one PR can appear in several runs.
export function pullLink(run: Run, value: string, repo: string) {
  if (run.dry_run === true) return null;
  const prefix = "https://github.com/" + repo + "/pull/";
  const number = value.startsWith(prefix) ? value.slice(prefix.length) : value.startsWith("#") ? value.slice(1) : "";
  return /^[1-9]\d*$/.test(number) ? prefix + number : null;
}

export function runStats(runs: Run[]) {
  const dry = runs.filter(r => r.dry_run === true).length;
  const live = runs.filter(r => r.dry_run === false).length;
  return { dry, live, unknown: runs.length - dry - live };
}

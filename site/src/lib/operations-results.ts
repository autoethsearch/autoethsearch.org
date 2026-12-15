import type { FindingRow, NodeEntry } from "./data.ts";
import type { indexFollowUpTasks } from "./follow-up-tasks.ts";
import { median } from "./operations.ts";
import { IN_REVIEW_STATES, reviewGroups, reviewerCount, standardSupport } from "./review-basis.ts";
import { publicFinding } from "./review-events.ts";
import { taskRecords } from "./task-work.ts";

const day = (date: string | undefined) => Math.floor(Date.parse(date ?? "") / 86_400_000);

export function validation(rows: FindingRow[], baseline: string, stamp: string) {
  const { assessed, incomplete } = reviewGroups(rows.filter(f =>
    publicFinding(f) && f.bundle?.finding.data.baseline === baseline && f.state !== "withdrawn"));
  const waits: number[] = [];
  let pending = 0, accepted = 0, supported = 0, withVotes = 0;
  for (const f of assessed) {
    if (f.state === "accepted") {
      accepted++;
      if (standardSupport(f)?.short === false) supported++;
    }
    if (!reviewerCount(f)) {
      if (IN_REVIEW_STATES.includes(f.state)) pending++;
      continue;
    }
    withVotes++;
    // Records often carry only calendar dates. Do not infer minute precision,
    // a queue duration, or the order of events within a day.
    const votes = f.outcome!.reviews.filter(r => r.counted).map(r => day(r.created));
    const first = Math.min(...votes);
    if (first >= day(f.created) && first <= day(stamp)) waits.push(first - day(f.created));
  }
  return { assessed: assessed.length, incomplete: incomplete.length, withVotes, pending, accepted, supported, wait: median(waits) };
}

// Count each question once per outcome. Only the current unambiguous API
// assignment and a direct, same-baseline record establish a connection.
export function discoveries(
  tasks: ReturnType<typeof indexFollowUpTasks>,
  nodes: Iterable<Pick<NodeEntry,"id"|"type"|"data"|"created">>,
  findings: FindingRow[],
) {
  const baselines = new Map<string,string>();
  for (const { current } of tasks.bySubject.values()) {
    if (current) baselines.set(current.id, current.baseline);
  }
  const records = taskRecords(nodes, baselines, findings.filter(publicFinding));
  let claims = 0, supported = 0, negative = 0;
  for (const rows of records.values()) {
    if (rows.some(r => r.finding)) claims++;
    if (rows.some(r => r.finding?.state === "accepted" && standardSupport(r.finding)?.short === false)) supported++;
    if (rows.some(r => r.node.type === "graveyard" && r.node.data.kind === "null-result")) negative++;
  }
  return { questions: baselines.size, claims, supported, negative };
}

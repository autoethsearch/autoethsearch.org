import type { FindingRow, NodeEntry } from "./data.ts";

type RecordKey = Pick<NodeEntry,"id"|"type"|"data"|"created">;
type Claim = Pick<FindingRow,"id"|"source"|"state">;

// Index once per build. Sharing a source file, author or review target does
// not establish that the work was done for this particular task.
export function taskRecords<T extends RecordKey, F extends Claim>(
  nodes: Iterable<T>, baselines: Map<string,unknown>, findings: F[],
) {
  const merged = new Map(findings.filter(f => f.source === "repo" &&
    !["withdrawn","redacted","intake","intake-rejected"].includes(f.state)).map(f => [f.id,f]));
  const index = new Map<string, {node:T; finding:F | undefined}[]>();
  for (const node of nodes) {
    if (!["coverage","graveyard","finding"].includes(node.type)) continue;
    const task = node.type === "graveyard" ? node.data.subject : node.data.task;
    if (typeof task !== "string" || typeof node.data.baseline !== "string" ||
        !node.data.baseline || baselines.get(task) !== node.data.baseline) continue;
    const finding = node.type === "finding" ? merged.get(node.id) : undefined;
    if (node.type === "finding" && !finding) continue;
    const rows = index.get(task) ?? [];
    rows.push({node,finding});
    index.set(task,rows);
  }
  for (const rows of index.values()) rows.sort((a,b) =>
    b.node.created.localeCompare(a.node.created) || a.node.id.localeCompare(b.node.id));
  return index;
}

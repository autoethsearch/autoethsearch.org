import type { ApiSnapshot } from "@sphincs/checker";
import type { FindingRow } from "./data.ts";

type Finding = Pick<FindingRow, "id" | "source" | "authors" | "state">;

// Never infer a merge from a lease receipt or from absence in the bounded open queue.
export function mergedPulls(
  snapshot: Pick<ApiSnapshot, "merged_findings" | "intake">,
  findings: Finding[],
  open: { number: number }[],
  repository: string,
) {
  const links = new Map<string, number>();
  const rows = snapshot.merged_findings;
  if (!Array.isArray(rows) || !rows.length) return links;
  const records = new Map(findings.map(f => [f.id, f]));
  const excludedIds = new Set(snapshot.intake.map(i => i.id));
  const excludedPulls = new Set([...open.map(p => p.number), ...snapshot.intake.map(i => i.pr)]);
  const seenIds = new Set<string>();
  const seenPulls = new Set<number>();
  for (const row of rows) {
    if (!row) continue;
    if (seenIds.has(row.id)) excludedIds.add(row.id);
    if (seenPulls.has(row.pr)) excludedPulls.add(row.pr);
    seenIds.add(row.id);
    seenPulls.add(row.pr);
  }
  for (const row of rows) {
    if (!row || excludedIds.has(row.id) || excludedPulls.has(row.pr)) continue;
    const { id, author, pr, pr_url } = row;
    const f = records.get(id);
    if (f?.source !== "repo" || f.state === "redacted" || !/^FND-\d+$/.test(id)) continue;
    if (!Number.isSafeInteger(author) || author < 1 || !f.authors.includes(author)) continue;
    if (Number.isSafeInteger(pr) && pr > 0 && pr_url === `${repository}/pull/${pr}`) links.set(id, pr);
  }
  return links;
}

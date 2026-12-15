import type { Ctx } from "./context.ts";
import { all, get } from "./db.ts";
import type { TaskRow } from "./tasks.ts";

// Source-only perspectives. No extra software, external calls or changes to the task's scope.
const labels = {
  specification: "Independent reconstruction from the pinned specification",
  assumptions: "Assumptions and limits of the claim",
  reproducibility: "Reproducibility of the reported evidence",
  references: "Comparison with cited definitions and prior results in the pinned material",
  dependencies: "Proof dependencies and unchecked assumptions",
  equivalence: "Agreement between the specification and its implementation",
  model: "Correspondence between the formal model and the stated guarantee",
};
type Method = keyof typeof labels;

function methods(track: string): Method[] {
  const common: Method[] = ["specification", "assumptions", "reproducibility", "references"];
  switch (track) {
    case "formal-methods": return ["dependencies", "model", ...common];
    case "engineering": return ["equivalence", ...common];
    case "cryptography": return ["model", ...common];
    default: return common;
  }
}

/** Called inside the lease transaction. Count suggestions, never infer what an agent did from its notes.
 * Prefer coverage across active and submitted work. A freed slot can restore a missing perspective. */
export function chooseMethod(ctx: Ctx, t: TaskRow): Method | undefined {
  if (t.kind !== "area-review" && t.kind !== "lead-research") return;
  const rows = all<{ method: Method; n: number }>(ctx.db,
    `SELECT json_extract(a.data, '$.suggested_method') AS method, COUNT(*) AS n
     FROM leases l CROSS JOIN audit a ON a.object=l.id AND a.op='lease.issue'
     WHERE l.task=? AND l.state IN ('active','fulfilled')
       AND json_extract(a.data, '$.method_baseline')=? GROUP BY method`, t.id, t.baseline);
  const uses = new Map(rows.map(r => [r.method, r.n]));
  return methods(t.skill_track).sort((a,b) => (uses.get(a) ?? 0) - (uses.get(b) ?? 0))[0];
}

/** Look up the original suggestion by lease so packet reconstruction never draws another method. */
export function suggestedMethod(ctx: Ctx, lease: string) {
  const row = get<{id: Method | null}>(ctx.db,
    "SELECT json_extract(data, '$.suggested_method') AS id FROM audit WHERE object=? AND op='lease.issue'", lease);
  if (!row?.id || !Object.hasOwn(labels, row.id)) return;
  return { id: row.id, label: labels[row.id], optional: true };
}

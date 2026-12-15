import { seedTask } from "@sphincs/checker";
import { directions, recommendation } from "@sphincs/checker/agenda";
import type { Ctx } from "./context.ts";
import { get } from "./db.ts";
import type { TaskRow } from "./tasks.ts";

/** At most one lead brief per seeded topic per UTC day. Called while holding the lease write lock.
 * Closing the lease does not erase the brief or create another lead for the same day. */
export function dailyLead(ctx: Ctx, t: TaskRow, day: string) {
  if (t.kind !== "lead-research" || t.synthetic || t.flagged || ctx.repo?.baselineCurrent !== t.baseline ||
      !/^R\d+$/.test(t.baseline) || t.path !== "tasks/" + t.id + ".md") return;
  const topic = directions.findIndex((_, i) => t.id === seedTask(t.baseline, 101 + i));
  if (topic < 0) return;
  if (get(ctx.db, `SELECT 1 FROM leases l CROSS JOIN audit a ON a.object=l.id AND a.op='lease.issue'
    WHERE l.task=? AND substr(l.issued_at,1,10)=?
      AND json_extract(a.data,'$.research_lead.baseline')=? LIMIT 1`,
    t.id, day, t.baseline)) return;
  return { topic, baseline: t.baseline, day };
}

export function leadBrief(ctx: Ctx, t: TaskRow, lease: string) {
  if (t.kind !== "lead-research" || t.baseline !== ctx.repo?.baselineCurrent || t.flagged || t.synthetic) return;
  const entry = get<{topic: number | null; day: string}>(ctx.db,
    `SELECT json_extract(data,'$.research_lead.topic') AS topic, json_extract(data,'$.research_lead.day') AS day
     FROM audit WHERE op='lease.issue' AND object=? AND json_extract(data,'$.research_lead.baseline')=?`,
    lease, t.baseline);
  if (!entry || entry.topic === null || !directions[entry.topic] || t.id !== seedTask(t.baseline, 101 + entry.topic)) return;
  const { lead, focus } = recommendation(entry.topic, "collect");
  return {
    area: lead, focus, day_utc: entry.day, optional: true,
    purpose: "Independent check of the assigned question against the pinned sources, including gaps in earlier evidence.",
    follow_ups: "Distinct open questions within scope can go in the usual deliverable’s follow_ups under protocol §6.12.",
    authority: "Ordinary research assignment. No additional permissions, points or decision rights.",
  };
}

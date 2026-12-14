// Sign-in result and one next action (ADR 0019). Shared by GET /me and the device-flow poll success body.
import type { Ctx } from "./context.ts";
import { getMeta } from "./db.ts";
import { firstTaskPreview } from "./leases.ts";
import { effectiveTier, missingRequirements, tierSource, type MissingRequirement, type PersonRow, type TierSource } from "./people.ts";
import { DAY, TIER_RANK, utcDay } from "./util.ts";

export interface NextAction {
  code: "request-exception" | "first-task" | "next-task";
  url: string;
  /** request-exception only: browsing and questions stay open to T0 observers. */
  questions_url?: string;
  /** first-task only: the suggested task's ID and kind (read-only peek; no lease was taken). */
  task?: string;
  kind?: string;
}

export interface Standing {
  tier: string;
  eligible: boolean;
  tier_source: TierSource;
  missing_requirements: MissingRequirement[];
  recheck_after: string | null;
  next_action: NextAction;
  preview_status?: ReturnType<typeof firstTaskPreview>["status"];
}

/** URL of the "Eligibility exception request" issue form. */
export function exceptionIssueUrl(ctx: Ctx): string {
  return `https://github.com/${ctx.config.contentRepo}/issues/new?template=${encodeURIComponent(ctx.config.exceptionTemplate)}`;
}

export function recheckQuota(ctx: Ctx, person: number) {
  const today = utcDay(ctx.now());
  const key = `recheck:${person}:${today}`;
  const value = getMeta(ctx.db, key);
  // Before counters, a successful recheck stored an ISO timestamp.
  const used = !value ? 0 : /^\d+$/.test(value) ? Number(value) : 1;
  const limit = Number(ctx.policy.tiers.recheck_per_day ?? 1);
  const reset = new Date(`${today}T00:00:00.000Z`).getTime() + DAY;
  return { key, used, limit, reset };
}

export function recheckAfter(ctx: Ctx, person: number): string | null {
  const { used, limit, reset } = recheckQuota(ctx, person);
  return used >= limit ? new Date(reset).toISOString() : null;
}

export function standing(ctx: Ctx, p: PersonRow, options: { explainPreview?: boolean } = {}): Standing {
  const tier = effectiveTier(ctx, p);
  const eligible = (TIER_RANK[tier] ?? 0) >= 1;
  const site = ctx.config.siteOrigin.replace(/\/$/, "");
  let next_action: NextAction;
  let preview: ReturnType<typeof firstTaskPreview> | undefined;
  if (!eligible) {
    next_action = { code: "request-exception", url: exceptionIssueUrl(ctx), questions_url: `${site}/questions/` };
  } else {
    preview = firstTaskPreview(ctx, p);
    const t = preview.task;
    // Repo tasks have a page at /node/<id>/; synthetic review tasks don't, so they point at the board.
    next_action = t && !t.synthetic
      ? { code: "first-task", url: `${site}/node/${t.id}/`, task: t.id, kind: t.kind }
      : { code: "next-task", url: `${site}/board/` };
  }
  return {
    tier: p.tier,
    eligible,
    tier_source: tierSource(ctx, p),
    missing_requirements: missingRequirements(ctx, p),
    recheck_after: recheckAfter(ctx, p.id),
    next_action,
    ...(options.explainPreview && preview ? { preview_status: preview.status } : {}),
  };
}

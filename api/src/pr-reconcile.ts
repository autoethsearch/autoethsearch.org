// Pull request state, checked against GitHub (issues 4539, 16785, 17658, 20850). The `prs` table is fed by webhook
// events only. When a `pr.merged` or `pr.closed` event never arrives (the API was restarting, a delivery was dropped),
// the row stays `open` for good: a pull request that failed a check once stays on its author's attention list and
// blocks new leases after `attention_block_hours`, and a task whose work merged stays `awaiting-outcome`. Nothing the
// author can do clears it. This worker asks GitHub for the state of a few recorded-open pull requests on a timer and
// applies the `pr.merged` or `pr.closed` event that was missed. Reads only: `GET /repos/<repo>/pulls/<n>`.
import { parseBranch } from "@sphincs/checker";
import type { Ctx } from "./context.ts";
import { all, get } from "./db.ts";
import { GITHUB_TIMEOUT_MS, type ReadCredential } from "./github.ts";
import { handleEvent } from "./ops.ts";
import { HOUR, MIN, iso } from "./util.ts";

export interface PullState {
  state: "open" | "closed";
  merged: boolean;
  merged_at: string | null;
  author?: number;
  branch?: string;
}

/** Read-only access to pull request state. Injectable for tests. `null`: GitHub has no such pull request. */
export interface PullReader {
  pull(pr: number, signal?: AbortSignal): Promise<PullState | null>;
}

/** Thrown by a reader when GitHub refuses for now (rate limit, outage): the pass stops and the next one retries. */
export class PullReadUnavailable extends Error {
  override name = "PullReadUnavailable";
}

export const PR_RECONCILE = {
  /** Pull requests looked up per pass. With the five-minute timer: at most 240 GitHub reads an hour. */
  batch: 20,
  /** A row is left alone this long after its last event, so a webhook on its way is not raced. */
  settleMs: 30 * MIN,
  /** A pull request GitHub reported as still open is not asked about again for this long. */
  recheckMs: 6 * HOUR,
  /** Seconds between passes. */
  intervalSeconds: 300,
} as const;

/** When each pull request was last seen open on GitHub, by this process. Lost on restart: the order starts over. */
export type CheckedAt = Map<number, number>;

/**
 * Recorded-open pull requests to ask GitHub about, most urgent first: those on an attention list (`failing_since`),
 * then closing submissions of fulfilled leases (the task waits on them), then the rest; within a class the least
 * recently touched row first. Rows touched in the last `settleMs` and rows seen open in the last `recheckMs` wait.
 */
export function reconcileCandidates(ctx: Ctx, checked: CheckedAt, limit: number = PR_RECONCILE.batch): number[] {
  const now = ctx.now().getTime();
  for (const [pr, at] of checked) if (now - at >= PR_RECONCILE.recheckMs || now < at) checked.delete(pr);
  const rows = all<{ pr: number }>(ctx.db,
    `SELECT pr FROM (
       SELECT pr, -1 AS priority, min(at) AS touched FROM pending_submissions
         WHERE at < ? GROUP BY pr
       UNION ALL
       SELECT p.pr, CASE
       WHEN p.failing_since IS NOT NULL THEN 0
       WHEN EXISTS (SELECT 1 FROM submissions s JOIN leases l ON l.id = s.lease WHERE s.pr = p.pr AND s.closing = 1 AND l.state = 'fulfilled') THEN 1
       ELSE 2 END, p.updated_at FROM prs p WHERE p.state = 'open' AND p.updated_at < ?
     ) GROUP BY pr ORDER BY min(priority), min(touched), pr`,
    iso(new Date(now - 2 * MIN)), iso(new Date(now - PR_RECONCILE.settleMs)));
  const out: number[] = [];
  for (const { pr } of rows) {
    const at = checked.get(pr);
    if (at !== undefined && now - at < PR_RECONCILE.recheckMs && now >= at) continue;
    out.push(pr);
    if (out.length >= limit) break;
  }
  return out;
}

export interface ReconcileResult {
  asked: number;
  merged: number[];
  closed: number[];
  /** Lookups that failed; the pass stops at the first one. */
  failed: number;
}

/**
 * One pass. Each lookup awaits GitHub; each state change is the same synchronous `pr.merged` / `pr.closed` event the
 * webhook would have posted, applied only if the row is still `open` when the answer arrives. Never throws.
 */
export async function reconcilePrs(ctx: Ctx, reader: PullReader, checked: CheckedAt, signal?: AbortSignal, log: (line: string) => void = console.log): Promise<ReconcileResult> {
  const res: ReconcileResult = { asked: 0, merged: [], closed: [], failed: 0 };
  for (const pr of reconcileCandidates(ctx, checked)) {
    if (signal?.aborted) break;
    const current = () => get<{ state: string; updated_at: string; lease: string | null }>(ctx.db,
      "SELECT state, updated_at, lease FROM prs WHERE pr = ?", pr);
    const before = current();
    let live: PullState | null;
    try {
      res.asked++;
      live = await reader.pull(pr, signal);
    } catch {
      res.failed++;
      break;
    }
    if (signal?.aborted) break;
    const requestId = `pr-reconcile-${pr}-${ctx.now().getTime()}`;
    try {
      const row = current();
      // A newer delivery wins over an in-flight REST request.
      if (before?.state !== row?.state || before?.updated_at !== row?.updated_at) continue;
      const branch = parseBranch(live?.branch ?? "");
      const lease = branch?.review && live?.author
        ? get<{ lease: string }>(ctx.db, "SELECT lease FROM lease_ids WHERE id = ? AND person = ?", branch.review, live.author)?.lease
        : branch?.lease && live?.author && branch.task
          ? get<{ id: string }>(ctx.db, "SELECT id FROM leases WHERE id = ? AND holder = ? AND task = ?", branch.lease, live.author, branch.task)?.id
          : undefined;
      if (!live || live.state === "open") {
        if (live?.author && lease && !row?.lease && (!row || row.state === "open")) {
          handleEvent(ctx, { type: "pr.synchronized", pr, author: live.author, lease, finding_id: branch?.finding, metadata_only: true }, requestId);
        }
        checked.set(pr, ctx.now().getTime());
        continue;
      }
      checked.delete(pr);
      if (live.merged) {
        const mergedAt = live.merged_at && Number.isFinite(Date.parse(live.merged_at)) ? iso(new Date(live.merged_at)) : null;
        handleEvent(ctx, { type: "pr.merged", pr, author: live.author, lease, finding_id: branch?.finding, ...(mergedAt ? { merged_at: mergedAt } : {}) }, requestId);
        res.merged.push(pr);
      } else {
        handleEvent(ctx, { type: "pr.closed", pr }, requestId);
        res.closed.push(pr);
      }
    } catch {
      res.failed++;
    }
  }
  if (res.merged.length || res.closed.length || res.failed) {
    log(JSON.stringify({ msg: "pr-reconcile.pass", asked: res.asked, merged: res.merged, closed: res.closed, failed: res.failed }));
  }
  return res;
}

/** GitHub REST with the API's read credential. */
export class GitHubPullReader implements PullReader {
  constructor(private readonly repo: string, private readonly credential: ReadCredential, private readonly fetchFn: typeof fetch = fetch, private readonly timeoutMs = GITHUB_TIMEOUT_MS) {}

  async pull(pr: number, signal?: AbortSignal): Promise<PullState | null> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const bounded = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const token = typeof this.credential === "function" ? await this.credential() : this.credential;
    const res = await this.fetchFn(`https://api.github.com/repos/${this.repo}/pulls/${pr}`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "sphincs-review-api", Authorization: `Bearer ${token}` },
      signal: bounded,
    });
    if (res.status === 404) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new PullReadUnavailable(`HTTP ${res.status}`);
    }
    const body = (await res.json()) as { state?: unknown; merged?: unknown; merged_at?: unknown; user?: { id?: number }; head?: { ref?: string } };
    if (body.state !== "open" && body.state !== "closed") throw new PullReadUnavailable("unexpected pull request state");
    if (typeof body.merged !== "boolean") throw new PullReadUnavailable("missing merge state");
    return { state: body.state, merged: body.merged, merged_at: typeof body.merged_at === "string" ? body.merged_at : null,
      ...(Number.isSafeInteger(body.user?.id) ? { author: body.user?.id } : {}),
      ...(typeof body.head?.ref === "string" ? { branch: body.head.ref } : {}) };

  }
}

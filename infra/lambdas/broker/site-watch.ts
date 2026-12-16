// Fixed endpoints only. No caller-supplied payload, URL or token leaves this function.
import type { FetchLike } from "../lib/ports.ts";

export const SITE_REPO = "autoethsearch/autoethsearch.org";
const base = "https://api.github.com/repos/" + SITE_REPO;
const minute = 60_000;
export type WatchResult = { fresh: boolean; action: "current" | "busy" | "cooldown" | "refresh" | "limited" };

export function snapshotAge(html: string, now: number): number {
  const iso = html.match(/data-snapshot-time="([^"]+)"/)?.[1];
  if (!iso) return Infinity;
  const stamp = Date.parse(iso);
  if (!Number.isFinite(stamp) || stamp > now + minute) return Infinity;
  const canonical = new Date(stamp).toISOString();
  return iso === canonical || iso === canonical.replace(".000Z", "Z") ? now - stamp : Infinity;
}

export async function watchSite(request: FetchLike, now: number, token: () => Promise<string>): Promise<WatchResult> {
  const ages = await Promise.all(["board", "leaderboards"].map(async page => {
    try {
      const response = await request("https://sphincs.review/" + page + "/", {
        redirect: "error", signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) return Infinity;
      return snapshotAge(await response.text(), now);
    } catch { return Infinity; }
  }));
  const oldest = Math.max(...ages);
  const fresh = oldest <= 15 * minute;
  if (oldest < 8 * minute) return { fresh, action: "current" };
  const headers = { Authorization: "Bearer " + await token(), Accept: "application/vnd.github+json",
    "User-Agent": "sphincs-review-publication", "Content-Type": "application/json" };
  const response = await request(base + "/actions/workflows/site.yml/runs?branch=main&per_page=50", {
    headers, redirect: "error", signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Cannot verify publication history");
  type Run = { status: string; created_at: string; updated_at: string; event: string };
  const { workflow_runs: runs } = await response.json() as { workflow_runs: Run[] };
  if (!Array.isArray(runs) || !runs.length || runs.some(r => !r || !r.status || !Number.isFinite(Date.parse(r.created_at)) ||
      !Number.isFinite(Date.parse(r.updated_at)))) throw new Error("Missing publication history");
  if (runs.some(r => r.status !== "completed")) return { fresh, action: "busy" };
  if (runs.some(r => now - Date.parse(r.updated_at) < 2 * minute ||
    (r.event === "repository_dispatch" && now - Date.parse(r.created_at) < 8 * minute))) return { fresh, action: "cooldown" };
  if (runs.filter(r => r.event === "repository_dispatch" && now - Date.parse(r.created_at) < 60 * minute).length >= 7)
    return { fresh, action: "limited" };
  const dispatch = await request(base + "/dispatches", {
    method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ event_type: "refresh-public-site" }),
  });
  if (dispatch.status !== 204) throw new Error("Publication request failed");
  return { fresh, action: "refresh" };
}

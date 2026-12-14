// Keep the GitHub request outside SQLite and before the request's idempotency
// lookup. Only new issuance checks the result, so retries can still replay a receipt.
import { mainPinCommit } from "@sphincs/checker";
import type { Ctx } from "./context.ts";
import { ApiError } from "./util.ts";

const REPO = "ethereum/lean-sphincs";
const MAIN = `https://api.github.com/repos/${REPO}/git/ref/heads/main`;
// At most 30 anonymous requests/hour per host, including failures.
const TTL = 120_000;
const SHA = /^[a-f0-9]{40}$/;
type ReadRef = (url: string, init: RequestInit) => Promise<Response>;

export class UpstreamHead {
  private cached?: { sha: string | null; at: number };
  private pending?: Promise<void>;

  constructor(private readonly read: ReadRef = fetch) {}

  private async lookup(): Promise<string | null> {
    try {
      const result = await this.read(MAIN, {
        method: "GET", redirect: "error", signal: AbortSignal.timeout(4_000),
        headers: { Accept: "application/vnd.github+json", "User-Agent": "sphincs-review-api", "Cache-Control": "no-cache" },
      });
      if (!result.ok) return null;
      const ref = await result.json() as { ref?: string; object?: { type?: string; sha?: string } };
      const sha = ref.object?.sha;
      return ref.ref === "refs/heads/main" && ref.object?.type === "commit" && typeof sha === "string" && SHA.test(sha) ? sha : null;
    } catch {
      return null;
    }
  }

  private fresh(now: number): boolean {
    return !!this.cached && this.cached.at <= now && now - this.cached.at < TTL;
  }

  async prepare(method: string, path: string, now: number): Promise<void> {
    if (method !== "POST" || (path !== "/api/v1/leases/next" && path !== "/api/v1/leases/claim")) return;
    if (this.fresh(now)) return;
    this.pending ??= this.lookup().then(sha => {
      this.cached = { sha, at: now };
      this.pending = undefined;
    });
    await this.pending;
  }

  // Read the active import at issuance time, never from a client or a previously
  // cached baseline. A content sync may have replaced the repo during the lookup.
  assertCurrent(ctx: Ctx): void {
    const repo = ctx.repo;
    const pinned = repo && mainPinCommit(repo.baselineCurrent,
      repo.pins.filter(p => p.data.baseline === repo.baselineCurrent).map(p => p.data));
    if (!pinned) {
      throw new ApiError("unavailable", "upstream-baseline-unverified", TTL / 1000);
    }
    const sha = this.cached?.sha;
    if (!sha || !this.fresh(ctx.now().getTime())) throw new ApiError("unavailable", "upstream-main-unverified", TTL / 1000);
    if (pinned !== sha) throw new ApiError("unavailable", "baseline-does-not-match-upstream-main", TTL / 1000);
  }
}

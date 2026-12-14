// In-memory token buckets (01 §6.4, policy/rates.yaml). Keys are numeric IDs or keyed hashes of addresses (REQ-1318).
import { ApiError } from "./util.ts";

interface Bucket {
  tokens: number;
  at: number;
  /** When the bucket is back to its fresh state; past this it is indistinguishable from a missing bucket. */
  idleAt: number;
}

/** Sweep idle buckets every this many writes, so the map tracks recent traffic instead of growing to a threshold. */
const SWEEP_EVERY = 1_000;
/** Hard upper bound on resident buckets to prevent memory exhaustion under distributed/IPv6 floods. */
// Several independent keys per contributor (address, writes, next-task).
const MAX_BUCKETS = 500_000;

export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  private writes = 0;

  get size(): number {
    return this.buckets.size;
  }

  /** Take one token from a bucket of `capacity` refilled at `perMs` tokens per millisecond. Throws rate-limited. */
  take(key: string, capacity: number, perMs: number, nowMs: number, reason: string, beforeDebit?: () => void): void {
    const b = this.buckets.get(key);
    const tokens = b ? Math.min(capacity, b.tokens + (nowMs - b.at) * perMs) : capacity;
    // A second, shared limit can refuse admission without charging or
    // allocating the per-address bucket. Run synchronously before debit.
    if (tokens >= 1) beforeDebit?.();
    const left = tokens < 1 ? tokens : tokens - 1;
    this.put(key, { tokens: left, at: nowMs, idleAt: nowMs + (capacity - left) / perMs }, nowMs);
    if (tokens < 1) throw new ApiError("rate-limited", reason, Math.max(1, Math.ceil((1 - tokens) / perMs / 1000)));
  }

  /** Minimum interval between calls (next-task 1 per 10 s). */
  interval(key: string, ms: number, nowMs: number, reason: string): void {
    const b = this.buckets.get(key);
    if (b && nowMs - b.at < ms) throw new ApiError("rate-limited", reason, Math.max(1, Math.ceil((ms - (nowMs - b.at)) / 1000)));
    this.put(key, { tokens: 0, at: nowMs, idleAt: nowMs + ms }, nowMs);
  }

  private put(key: string, b: Bucket, nowMs: number): void {
    if (this.buckets.has(key)) this.buckets.delete(key); // refresh LRU recency
    this.buckets.set(key, b);
    if (++this.writes % SWEEP_EVERY === 0) this.gc(nowMs);
    if (this.buckets.size > MAX_BUCKETS) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }
  }

  private cursor?: IterableIterator<[string, Bucket]>;

  // Bounded incremental collection keeps request latency independent of
  // the number of recently active addresses. End at most one pass per tick.
  private gc(nowMs: number): void {
    this.cursor ??= this.buckets.entries();
    for (let i = 0; i < SWEEP_EVERY * 2; i++) {
      const entry = this.cursor.next();
      if (entry.done) { delete this.cursor; break; }
      const [k, b] = entry.value;
      if (nowMs >= b.idleAt) this.buckets.delete(k);
    }
  }
}

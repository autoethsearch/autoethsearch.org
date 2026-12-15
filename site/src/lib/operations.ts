import type { SnapshotAuditEntry, SnapshotLease } from "@sphincs/checker";

type Entry = Pick<SnapshotAuditEntry, "op" | "at" | "object" | "prior_state" | "new_state">;
type Lease = Pick<SnapshotLease, "id" | "holder" | "task" | "state" | "issued_at" | "submissions" | "release_reason">;

export function median(samples: number[]) {
  const values = samples.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return { count: values.length, value: !values.length ? null : values.length % 2
    ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2 };
}

export function elapsed(ms: number | null) {
  if (ms === null) return "No sample";
  if (ms < 60_000) return "<1 min";
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? minutes + " min" : Math.floor(minutes / 60) + " h" +
    (minutes % 60 ? " " + minutes % 60 + " min" : "");
}

// The public audit tail can start midway through an assignment. A retry or an
// updated claim must never stand in for the missing first event.
export function operations(leases: Lease[], audit: Entry[], stamp: string) {
  const end = Date.parse(stamp);
  if (!Number.isFinite(end)) return null;
  const start = end - 7 * 86_400_000;
  const issues = new Map<string, number>();
  const receipts = new Map<string, number>();
  const intakes = new Map<string, number>();
  const merges = new Map<string, number>();
  for (const e of audit) {
    const at = Date.parse(e.at);
    if (!(at >= start && at <= end)) continue;
    const series = e.op === "lease.issue" ? issues :
      e.op === "lease.submission" ? receipts :
      e.op === "intake.record" && e.prior_state === null && e.new_state === "intake" ? intakes :
      e.op === "intake.state" && e.new_state === "merged" ? merges : null;
    if (series) series.set(e.object, Math.min(series.get(e.object) ?? Infinity, at));
  }
  function timing(from: Map<string, number>, to: Map<string, number>) {
    const durations: number[] = [];
    for (const [id, at] of from) {
      const finish = to.get(id);
      if (finish !== undefined && finish >= at) durations.push(finish - at);
    }
    return median(durations);
  }

  const seen = new Set<string>();
  const attempts = new Set<string>();
  let expired = 0, released = 0, blocked = 0, repeated = 0, submitted = 0;
  for (const l of leases) {
    const at = Date.parse(l.issued_at);
    if (!(at >= start && at <= end) || seen.has(l.id)) continue;
    seen.add(l.id);
    const key = l.holder + "/" + l.task;
    if (attempts.has(key)) repeated++;
    attempts.add(key);
    if (l.submissions.length) submitted++;
    else if (l.state === "expired") expired++;
    else if (l.state === "released") {
      released++;
      if (l.release_reason === "blocked-tool" || l.release_reason === "blocked-knowledge") blocked++;
    }
  }
  return {
    starts: seen.size, expired, released, blocked, repeated, submitted,
    toSubmit: timing(issues, receipts), toMerge: timing(intakes, merges),
  };
}

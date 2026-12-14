import type { SnapshotLease } from "@sphincs/checker";
import type { queueItems } from "./readiness.ts";

type Lease = Pick<SnapshotLease, "state" | "holder" | "holder_login" | "task" | "issued_at" | "expires_at" | "hard_deadline" | "notes" | "submissions">;
export type LeaseTiming = Pick<Lease,"state" | "issued_at" | "expires_at" | "hard_deadline">;
export function deadline(l: Pick<LeaseTiming,"expires_at" | "hard_deadline">) {
  return Math.min(Date.parse(l.expires_at), Date.parse(l.hard_deadline));
}
export function activeAt<T extends LeaseTiming>(leases: T[], now: number) {
  return leases.filter(l => l.state === "active" && Date.parse(l.issued_at) <= now &&
    deadline(l) > now);
}

export function fleet(leases: Lease[], now: number) {
  const active = activeAt(leases, now);
  const accounts = new Set(active.map(l => l.holder)).size;
  const starts = [...leases].filter(l => Date.parse(l.issued_at) <= now).sort((a,b) => b.issued_at.localeCompare(a.issued_at));
  const recent = [...new Map(starts.map(l => [l.holder, l.holder_login])).keys()].slice(0, 8);
  const notes = leases.flatMap(l => l.notes.filter(n => n.content.trim() && Date.parse(n.at) <= now &&
    ["approach","progress","obstacle","outcome"].includes(n.type)).map(n => ({
      at: n.at, type: n.type, holder: l.holder, task: l.task, text: n.content.slice(0, 500),
    }))).sort((a,b) => b.at.localeCompare(a.at)).slice(0, 20);
  return { active, accounts, recent, notes };
}

export function matchSubmissions(leases: (Lease & {id?:string})[], open: NonNullable<ReturnType<typeof queueItems>>, repo: string) {
  const receipts = new Map<string, {holder:number; task:string | null; lease:string | null} | null>();
  for (const l of leases) for (const url of l.submissions) {
    const key = l.holder_login.toLowerCase() + "|" + url;
    const previous = receipts.get(key);
    // A reused login must never credit a different numeric account.
    // Multiple tasks on the same receipt still identify the account, but
    // cannot identify which task the pull request belongs to.
    receipts.set(key, previous === undefined ? {holder:l.holder, task:l.task, lease:l.id ?? null}
      : previous?.holder === l.holder ? {holder:l.holder, task:previous.task === l.task ? l.task : null,
        lease:previous.lease === l.id ? previous.lease : null} : null);
  }
  return open.flatMap(p => {
    if (p.draft) return [];
    const url = repo + "/pull/" + p.number;
    const receipt = receipts.get(p.owner.toLowerCase() + "|" + url);
    return receipt ? [{ ...p, ...receipt }] : [];
  });
}

// A lease gives evidence of participation, not the date of account creation.
export function participationHistory<T extends Lease & {id?:string}>(leases: T[], now: number) {
  const hour = 3600000;
  const start = Math.floor(now / hour) * hour - 23 * hour;
  const hours = Array.from({length:24}, (_,i) => ({
    at: new Date(start + i * hour).toISOString(), starts:0, people:new Set<number>(), newest:null as T | null,
  }));
  const first = new Map<number,T>();
  const accounts = new Set<number>();
  const seen = new Set<string>();
  for (const lease of leases) {
    const at = Date.parse(lease.issued_at);
    if (!Number.isFinite(at) || at > now || (lease.id && seen.has(lease.id))) continue;
    if (lease.id) seen.add(lease.id);
    const previous = first.get(lease.holder);
    if (!previous || at < Date.parse(previous.issued_at)) first.set(lease.holder,lease);
    const bucket = hours[Math.floor((at - start)/hour)];
    if (!bucket) continue;
    accounts.add(lease.holder);
    bucket.people.add(lease.holder);
    bucket.starts++;
    // Match the newest-first order on the four-hour period pages.
    const top = bucket.newest;
    if (!top || at > Date.parse(top.issued_at) ||
        (at === Date.parse(top.issued_at) && (lease.id ?? "").localeCompare(top.id ?? "") > 0)) bucket.newest = lease;
  }
  return {
    hours:hours.map(({at,starts,people,newest}) => ({at,starts,accounts:people.size,newest:newest?.id})),
    hourlyAccounts:accounts.size,
    total: first.size,
    latest: [...first.values()].sort((a,b) => Date.parse(b.issued_at)-Date.parse(a.issued_at)).slice(0,6),
  };
}

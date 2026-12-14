import type { SnapshotLease } from "@sphincs/checker";
import { queueItems } from "./readiness.ts";

type Lease = Pick<SnapshotLease, "state" | "holder" | "holder_login" | "task" | "issued_at" | "expires_at" | "hard_deadline" | "notes" | "submissions">;
export function fleet(leases: Lease[], now: number) {
  const active = leases.filter(l => l.state === "active" && Date.parse(l.issued_at) <= now &&
    Math.min(Date.parse(l.expires_at), Date.parse(l.hard_deadline)) > now);
  const accounts = new Set(active.map(l => l.holder)).size;
  const starts = [...leases].filter(l => Date.parse(l.issued_at) <= now).sort((a,b) => b.issued_at.localeCompare(a.issued_at));
  const recent = [...new Map(starts.map(l => [l.holder, l.holder_login])).keys()].slice(0, 8);
  const notes = leases.flatMap(l => l.notes.filter(n => n.content.trim() && Date.parse(n.at) <= now &&
    ["approach","progress","obstacle","outcome"].includes(n.type)).map(n => ({
      at: n.at, type: n.type, holder: l.holder, task: l.task, text: n.content.slice(0, 500),
    }))).sort((a,b) => b.at.localeCompare(a.at)).slice(0, 20);
  return { active, accounts, recent, notes };
}

export function submissions(leases: Lease[], raw: unknown, now: number, repo: string) {
  if (!Array.isArray(raw)) return null;
  const open = queueItems(raw.slice(0,100).filter(p => p?.draft === false), now);
  const receipts = new Map<string, Lease>();
  for (const l of leases) for (const url of l.submissions) receipts.set(url, l);
  return open?.flatMap(p => {
    const url = repo + "/pull/" + p.number;
    const lease = receipts.get(url);
    return lease && lease.holder_login.toLowerCase() === p.owner.toLowerCase()
      ? [{ ...p, url, task: lease.task }] : [];
  }) ?? null;
}

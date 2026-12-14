import { deadline } from "./fleet.ts";
import type { SnapshotLease } from "@sphincs/checker";

import { pageSize, periodUrl } from "./period.ts";

const DAY = 86_400_000;
type Start = Pick<SnapshotLease, "id" | "holder" | "task" | "issued_at" | "state">;

// The public snapshot covers active leases and the last week of closed ones.
// Count by issue time so a long-running assignment cannot appear to be a new start.
export function participationWeek<T extends Start>(leases: readonly T[], timestamp: string) {
  const end = Date.parse(timestamp);
  if (!Number.isFinite(end)) return null;
  const start = Math.floor(end / DAY) * DAY - 6 * DAY;
  const dates = Array.from({length:7}, (_,i) => new Date(start + i * DAY).toISOString().slice(0,10));
  const days = dates.map(() => 0);
  // Four-hour UTC blocks share the week’s deduplication and snapshot cutoff.
  const blocks = Array.from({length:42}, (_,i) => {
    const at = start + i * DAY / 6;
    return {
      at:new Date(at).toISOString(), future:at > end,
      people:new Set<number>(), starts:[] as T[],
    };
  });
  const newest = (a:T,b:T) => Date.parse(b.issued_at) - Date.parse(a.issued_at) || b.id.localeCompare(a.id);
  const byPerson = new Map<number, {days:number[]; starts:T[]}>();
  const seen = new Set<string>();
  let fulfilled = 0;
  const distinct = new Set<string>();
  for (const l of leases) {
    const time = Date.parse(l.issued_at);
    if (!Number.isFinite(time) || time < start || time > end || seen.has(l.id)) continue;
    seen.add(l.id);
    const i = Math.floor((time - start) / DAY);
    const block = blocks[Math.floor((time - start) / (DAY / 6))]!;
    block.people.add(l.holder);
    block.starts.push(l);
    const row = byPerson.get(l.holder) ?? {days:dates.map(() => 0), starts:[] as T[]};
    row.days[i] = row.days[i]! + 1;
    row.starts.push(l);
    byPerson.set(l.holder,row);
    days[i] = days[i]! + 1;
    if (l.state === "fulfilled") fulfilled++;
    distinct.add(l.task);
  }
  // Build once, in exactly the order used by the static period pages.
  const startLinks = new Map<string,string>();
  for (const block of blocks) {
    block.starts.sort(newest);
    block.starts.forEach((lease,i) => {
      startLinks.set(lease.id,periodUrl(block.at,1+Math.floor(i/pageSize)) + "#start-" + encodeURIComponent(lease.id));
    });
  }
  for (const row of byPerson.values()) row.starts.sort(newest);
  const latest = [...byPerson.values()].map(row => row.starts[0]!).sort(newest);
  return {dates,days,blocks,startLinks,byPerson,latest,starts:seen.size,fulfilled,tasks:distinct.size};
}

// A small, local preview for /fleet/#participant=… . Never attribute an old
// handle to a different account or infer that an omitted person has no work.
export function followStarts(
  week: ReturnType<typeof participationWeek<Pick<SnapshotLease, keyof Start | "holder_login" | "expires_at" | "hard_deadline">>>,
  people: Iterable<{id:number; login:string | null}>,
  now: number,
) {
  const starts: [string, [string, number, string, string]][] = [];
  if (!week) return starts;
  const owners = new Map<string, number | null>();
  for (const {id, login} of people) {
    if (!login) continue;
    const key = login.toLowerCase();
    owners.set(key, owners.has(key) && owners.get(key) !== id ? null : id);
  }
  for (const l of week.latest) {
    const key = l.holder_login.toLowerCase();
    const href = week.startLinks.get(l.id);
    if (!href || !key || owners.get(key) !== l.holder) continue;
    const state = l.state === "active" && !(deadline(l) > now) ? "deadline passed" : l.state;
    starts.push([key, [href, Date.parse(l.issued_at), l.task, state]]);
    if (starts.length === 1000) break;
  }
  return starts;
}

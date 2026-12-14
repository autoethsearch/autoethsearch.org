import type { SnapshotLease } from "@sphincs/checker";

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
  for (const block of blocks) block.starts.sort(newest);
  for (const row of byPerson.values()) row.starts.sort(newest);
  const latest = [...byPerson.values()].map(row => row.starts[0]!).sort(newest);
  return {dates,days,blocks,byPerson,latest,starts:seen.size,fulfilled,tasks:distinct.size};
}

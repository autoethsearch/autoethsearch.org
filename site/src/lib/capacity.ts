// The same calculation powers the static snapshot and the public board refresh.
// Never substitute repository defaults for the slot limits the service reports.
import type { SnapshotTaskLive } from "@sphincs/checker";

type Occupancy = Pick<SnapshotTaskLive, "id" | "state" | "slots" | "active" | "fulfilled">;
const counts = () => ({ fixed: 0, free: 0, tasks: 0, uncapped: 0 });
export function capacity(rows: Occupancy[], tracks: Map<string, string>) {
  const total = counts();
  const byTrack = new Map<string, ReturnType<typeof counts>>();
  for (const row of rows) {
    if (row.state !== "open") continue;
    const track = tracks.get(row.id) ?? "unclassified";
    const group = byTrack.get(track) ?? counts();
    byTrack.set(track, group);
    for (const item of [total, group]) {
      if (row.slots === 0) item.uncapped++;
      else {
        item.tasks++;
        item.fixed += row.slots;
        item.free += Math.max(0, row.slots - row.active - row.fulfilled);
      }
    }
  }
  return { total, byTrack, peak: Math.max(1, ...Array.from(byTrack.values(), g => g.fixed)) };
}

export function readBoard(raw: unknown, previous: number, expected: Set<string>, states: string[], now: number) {
  const data = raw as { schema?: unknown; generated_at?: unknown; tasks?: Occupancy[] } | null;
  if (data?.schema !== "sphincs-board/1" || typeof data.generated_at !== "string" ||
      !Array.isArray(data.tasks) || !data.tasks.length) return null;
  const at = Date.parse(data.generated_at);
  if (!Number.isFinite(at) || at < previous || at > now + 60_000 || at < now - 120_000) return null;
  const ids = new Set<string>();
  let sum = 0;
  for (const row of data.tasks) {
    if (!row || typeof row.id !== "string" || !row.id || ids.has(row.id) || !states.includes(row.state) ||
        ![row.slots, row.active, row.fulfilled].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
    sum += row.slots;
    if (!Number.isSafeInteger(sum)) return null;
    ids.add(row.id);
  }
  for (const id of expected) if (!ids.has(id)) return null;
  return { at, ids, rows: data.tasks };
}

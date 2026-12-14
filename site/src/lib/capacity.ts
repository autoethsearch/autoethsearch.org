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

// Only compare bounded, open tasks. The board remains authoritative for availability.
export function capacityDetails(rows: Occupancy[], policySlots: unknown) {
  let open = 0, available = 0, different = 0;
  let min = Infinity, max = 0;
  for (const row of rows) {
    if (row.state !== "open" || row.slots === 0) continue;
    open++;
    if (row.active + row.fulfilled < row.slots) available++;
    if (row.slots !== policySlots) different++;
    min = Math.min(min, row.slots);
    max = Math.max(max, row.slots);
  }
  if (!open) return null;
  const range = min === max ? String(min) : min + "–" + max;
  const summary = "Fixed limits · " + range + (max === 1 ? " slot" : " slots") + " per task. " +
    (open === 1 ? (available ? "This task has space." : "This task is full.") : available + " of " + open + " tasks have space.");
  const warning = different && typeof policySlots === "number" && Number.isSafeInteger(policySlots) && policySlots > 0 && policySlots <= 100
    ? "The published policy specifies " + policySlots + (policySlots === 1 ? " slot" : " slots") +
      " per task. " + different + (different === 1 ? " task differs." : " tasks differ.") +
      " Counts here use the board limits."
    : "";
  return { summary, warning };
}

export function readBoard(raw: unknown, previous: number, expected: Set<string>, states: string[], now: number) {
  const data = raw as { schema?: unknown; generated_at?: unknown; tasks?: Occupancy[]; assignment_capacity?: unknown } | null;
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
  return { at, ids, rows: data.tasks, assignmentCapacity:data.assignment_capacity };
}

export function assignmentSummary(board: NonNullable<ReturnType<typeof readBoard>>) {
  // The standing task can be claimed by name only. An older board can also
  // include scheduled tasks or pending lease expiry, so it gives an upper bound.
  const ceiling = capacity(board.rows.filter(t => t.id !== "unsolicited-finding"),new Map()).total;
  const pool = board.assignmentCapacity as {free?:unknown; uncapped?:unknown} | null | undefined;
  let {free,uncapped} = ceiling;
  if (pool !== undefined) {
    if (typeof pool?.free !== "number" || !Number.isSafeInteger(pool.free) || pool.free < 0 || pool.free > free ||
        typeof pool.uncapped !== "number" || !Number.isSafeInteger(pool.uncapped) || pool.uncapped < 0 ||
        pool.uncapped > uncapped) return null;
    free = pool.free;
    uncapped = pool.uncapped;
  }
  if (!free && !uncapped) return "No open tasks with space for automatic assignment reported. Check back later.";
  const counts = [];
  if (free) counts.push(free + (free === 1 ? " free slot" : " free slots") + " on tasks with fixed limits");
  if (uncapped) counts.push(uncapped + (uncapped === 1 ? " open task" : " open tasks") + " without a slot limit");
  const scope = pool === undefined ? "Board estimate · Up to " : "Automatic assignment pool · ";
  return scope + counts.join(" · ") + ".";
}

// The task board's view model (UX audit, KICKOFF19 section 5): one column per task state, at most COLUMN_CAP cards
// in a column with a "Show all N" link to the state's facet page, and a one-line stub for a state with no tasks.
// Pure functions over task rows (types only from data.ts), so the cap is unit-tested without loading the repo.
import { TASK_STATES, type TaskState } from "@sphincs/checker";
import type { TaskRow } from "./data.ts";
import { plural } from "./format.ts";

/** Cards shown in one board column before the rest moves behind "Show all N". */
export const COLUMN_CAP = 20;

/**
 * The cap for this build. BOARD_COLUMN_CAP (a whole number above zero) overrides the default; the e2e suite builds
 * a second copy of the board with a cap of 1, because the fixture tree has too few tasks to reach 20.
 */
export function columnCap(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.BOARD_COLUMN_CAP);
  return Number.isInteger(n) && n > 0 ? n : COLUMN_CAP;
}

export type BoardFacet = "kind" | "track" | "state";
export const BOARD_FACETS: Readonly<Record<BoardFacet, string>> = { kind: "Kind", track: "Track", state: "State" };

/** The facet page that lists every task with this kind, track or state as a table. */
export function facetHref(facet: BoardFacet, value: string): string {
  return `/board/${facet}/${value}/`;
}

/** The tasks a facet page lists, in board order. */
export function facetRows<T extends Pick<TaskRow, "kind" | "track" | "state">>(rows: readonly T[], facet: BoardFacet, value: string): T[] {
  return rows.filter((t) => (facet === "kind" ? t.kind : facet === "track" ? t.track : t.state) === value);
}

export interface BoardColumn<T> {
  state: TaskState;
  /** Every task in this state. */
  total: number;
  /** The cards the board shows: the first `cap` in board order. */
  shown: T[];
  /** Where "Show all N" goes; null when the column shows all of its tasks. */
  moreHref: string | null;
}

/** One column per task state, in protocol order. A state with no tasks comes back with total 0 (the board prints a stub). */
export function boardColumns<T extends Pick<TaskRow, "state">>(rows: readonly T[], cap: number = COLUMN_CAP): BoardColumn<T>[] {
  return TASK_STATES.map((state) => {
    const list = rows.filter((r) => r.state === state);
    return { state, total: list.length, shown: list.slice(0, cap), moreHref: list.length > cap ? facetHref("state", state) : null };
  });
}

export interface BoardTotals {
  tasks: number;
  catalog: number;
  unlimited: number;
  unlimitedLeases: number;
  /** Capacity of limited tasks only. */
  slots: number;
  /** Occupied limited slots. */
  leased: number;
  /** Slots whose work was handed in. */
  fulfilled: number;
}

type SlotRow = Pick<TaskRow, "slots" | "active" | "fulfilled"> & { live?: boolean };

export function boardTotals(rows: readonly SlotRow[]): BoardTotals {
  const result = { tasks: rows.length, catalog: 0, slots: 0, leased: 0, unlimited: 0, unlimitedLeases: 0, fulfilled: 0 };
  for (const row of rows) {
    if (row.live === false) {
      result.catalog++;
      continue;
    }
    if (row.slots === NO_LIMIT) {
      result.unlimited++;
      result.unlimitedLeases += row.active;
    } else {
      result.slots += row.slots;
      result.leased += row.active;
    }
    result.fulfilled += row.fulfilled;
  }
  return result;
}

export function boardSummary(t: BoardTotals): string {
  const parts = [plural(t.tasks, "task")];
  if (t.slots) parts.push(t.leased + " of " + plural(t.slots, t.unlimited ? "limited slot" : "slot") + " leased");
  if (t.unlimited) parts.push(plural(t.unlimitedLeases, "active lease") + (t.slots ? " on unlimited tasks" : " · No slot limit"));
  if (t.fulfilled) parts.push(t.fulfilled + " fulfilled");
  if (t.catalog) parts.push(t.catalog === t.tasks ? "No board data" : plural(t.catalog, "task") + " without board data");
  return parts.join(" · ");
}

/** The task API's value for a task without a slot limit (api/src/tasks.ts, UNBOUNDED). */
const NO_LIMIT = 0;

/** "1 of 3 slots leased", with ", 1 fulfilled" when some of the work is already in. A task without a slot limit says so. */
export function slotText(t: SlotRow): string {
  if (t.live === false) return "Slots unknown";
  const done = t.fulfilled > 0 ? `, ${t.fulfilled} fulfilled` : "";
  return t.slots === NO_LIMIT ? `${t.active} leased${done}, no slot limit` : `${t.active} of ${plural(t.slots, "slot")} leased${done}`;
}

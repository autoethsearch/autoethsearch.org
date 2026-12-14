import type { Ctx } from "./context.ts";
import { all } from "./db.ts";
import { liveState, MERGED_LEASE_SQL, type TaskRow } from "./tasks.ts";
import { DAY, iso } from "./util.ts";

interface PublicBoardTask {
  id: string;
  state: string;
  slots: number;
  active: number;
  fulfilled: number;
  holders: string[];
}

/** Public board occupancy without the full snapshot, per-task queries or lease identifiers. */
export function publicBoard(ctx: Ctx): { schema: "sphincs-board/1"; generated_at: string; field_notes: true; tasks: PublicBoardTask[] } {
  const now = iso(ctx.now());
  type Row = Pick<TaskRow, "id" | "base_state" | "slots"> & { active: number; fulfilled: number; merged: number; logins: string };
  const tasks = all<Row>(ctx.db,
    `SELECT t.id, t.base_state, t.slots,
       COUNT(*) FILTER (WHERE l.state = 'active') AS active,
       COUNT(*) FILTER (WHERE l.state = 'fulfilled') AS fulfilled,
       COUNT(*) FILTER (WHERE ${MERGED_LEASE_SQL}) AS merged,
       json_group_array(p.login ORDER BY l.slot) FILTER (WHERE l.state = 'active' AND p.login IS NOT NULL) AS logins
     FROM tasks t LEFT JOIN leases l ON l.task = t.id AND
       (l.state = 'fulfilled' OR (l.state = 'active' AND l.expires_at > ? AND l.hard_deadline > ?))
     LEFT JOIN people p ON p.id = l.holder
     GROUP BY t.id ORDER BY t.id`, now, now);
  return {
    schema: "sphincs-board/1",
    generated_at: now,
    field_notes: true,
    tasks: tasks.map((task) => ({
      id: task.id, state: liveState(ctx, task, task), slots: task.slots,
      active: task.active, fulfilled: task.fulfilled, holders: JSON.parse(task.logins) as string[],
    })),
  };
}

/** Bound work even if old, flagged or malformed rows dominate the archive.
 * Never send lease identifiers, account IDs, flags or agent declarations.
 * Content remains untrusted plain text. */
export function publicFieldNotes(ctx: Ctx) {
  const now = ctx.now();
  const since = iso(new Date(now.getTime() - 7 * DAY));
  const notes = all<{ task: string; login: string; type: string; at: string; text: string }>(ctx.db,
    `WITH recent AS MATERIALIZED (SELECT seq, lease, author, task, at, type, content, flags FROM notes ORDER BY seq DESC LIMIT 100)
     SELECT n.task, p.login, n.type, n.at, substr(n.content, 1, 500) AS text
     FROM recent n JOIN leases l ON l.id = n.lease AND l.task = n.task AND l.holder = n.author
     JOIN people p ON p.id = n.author
     WHERE n.at BETWEEN ? AND ? AND n.at >= l.issued_at
       AND n.flags = '[]' AND n.type IN ('approach','progress','obstacle','outcome')
       AND trim(n.content) != '' AND p.login != ''
       AND (l.state = 'active' OR l.ended_at >= ?)
     ORDER BY n.at DESC, n.seq DESC LIMIT 20`, since, iso(now), since);
  return { schema: "sphincs-field-notes/1", generated_at: iso(now), notes };
}

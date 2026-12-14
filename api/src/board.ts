import type { Ctx } from "./context.ts";
import { all, get } from "./db.ts";
import { latestEndedAssignment } from "./leases.ts";
import { redactedReview, DISPATCHABLE_TASKS_SQL, UNSOLICITED, liveState, MERGED_LEASE_SQL, type TaskRow } from "./tasks.ts";
import { DAY, iso } from "./util.ts";

interface AssignmentCapacity { free:number; uncapped:number }
interface FirstStart { login: string; at: string }

interface PublicBoardTask {
  id: string;
  state: string;
  slots: number;
  active: number;
  fulfilled: number;
  holders: string[];
}

// All three live views identify contributors by public handle alone. Check
// against the whole directory, including people with no current assignment.
const PUBLIC_LOGIN_SQL = `length(p.login) BETWEEN 1 AND 39
  AND p.login NOT GLOB '*[^a-zA-Z0-9_-]*'
  AND NOT EXISTS (SELECT 1 FROM people other
    WHERE other.login = p.login COLLATE NOCASE AND other.id != p.id)`;

/** Public board occupancy without the full snapshot, per-task queries or lease identifiers. */
export function publicBoard(ctx: Ctx): { schema: "sphincs-board/1"; generated_at: string; field_notes: true; assignment_capacity: AssignmentCapacity; assignment_slots: [string,number][]; active_accounts: number; tasks: PublicBoardTask[]; first_starts: FirstStart[]; first_start_ages?: [string,number][]; first_tasks?: [string,string][]; first_start_count: number } {
  const now = iso(ctx.now());
  type Row = Pick<TaskRow, "id" | "base_state" | "slots"> & { active: number; fulfilled: number; merged: number; logins: string };
  const tasks = all<Row>(ctx.db,
    `SELECT t.id, t.base_state, t.slots,
       COUNT(*) FILTER (WHERE l.state = 'active') AS active,
       COUNT(*) FILTER (WHERE l.state = 'fulfilled') AS fulfilled,
       COUNT(*) FILTER (WHERE ${MERGED_LEASE_SQL}) AS merged,
       json_group_array(json_array(l.holder,p.login) ORDER BY l.slot) FILTER (WHERE l.state = 'active') AS logins
     FROM tasks t LEFT JOIN leases l ON l.task = t.id AND
       (l.state = 'fulfilled' OR (l.state = 'active' AND l.issued_at <= ? AND l.expires_at > ? AND l.hard_deadline > ?))
     LEFT JOIN people p ON l.state = 'active' AND p.id = l.holder AND ${PUBLIC_LOGIN_SQL}
     GROUP BY t.id ORDER BY t.id`, now, now, now);
  // Count each holder once across tasks, including accounts without a public
  // name. Never attribute two people's assignments to one case-folded login.
  const accounts = new Set<number>();
  const publicTasks = tasks.map(task => {
    const pairs = JSON.parse(task.logins) as [number,string | null][];
    const holders:string[] = [];
    for (const [id,login] of pairs) {
      accounts.add(id);
      if (login) holders.push(login);
    }
    return {
      id:task.id,state:liveState(ctx,task,task),slots:task.slots,
      active:task.active,fulfilled:task.fulfilled,holders,
    };
  });
  // Only the first recorded assignment of a public account can qualify.
  // Include earlier ended work in the history check, even on a different task.
  const since = iso(new Date(Date.parse(now) - 600000));
  // Keep the existing preview for older clients. The remaining rows use
  // elapsed milliseconds so each name needs no repeated UTC date.
  const starts = all<FirstStart & { origin:string | null }>(ctx.db,
    `WITH active AS (
       SELECT l.holder, min(l.issued_at) AS issued, count(*) AS assignments
       FROM leases l JOIN tasks t ON t.id = l.task
       WHERE l.state = 'active' AND l.issued_at <= ? AND l.expires_at > ?
         AND l.hard_deadline > ?
       GROUP BY l.holder
       HAVING min(l.issued_at) > ?
     )
     SELECT p.login, issued AS at,
       CASE WHEN a.assignments > 1 THEN (
         SELECT min(s.task) FROM leases s
         WHERE s.holder = a.holder AND s.issued_at = a.issued AND s.state = 'active'
           AND s.expires_at > ? AND s.hard_deadline > ?
         HAVING min(s.task) = max(s.task)
       ) END AS origin
     FROM active a JOIN people p ON p.id = a.holder
     WHERE ${PUBLIC_LOGIN_SQL}
       AND NOT EXISTS (SELECT 1 FROM leases prev WHERE prev.holder = a.holder AND prev.issued_at < a.issued)
     ORDER BY issued DESC, login`, now, now, now, since, now, now);
  // Only disambiguate concurrent assignments. Simultaneous starts on two
  // different tasks do not establish which task came first.
  const origins: [string,string][] = [];
  for (const {login,origin} of starts) if (origin) origins.push([login,origin]);
  const generated = Date.parse(now);
  const older = starts.slice(100).map(({login,at}): [string,number] => [login,generated - Date.parse(at)]);
  // Derive the totals and per-task counts from the same dispatcher reading.
  const pool = all<{id:string; free:number}>(ctx.db,
    `SELECT t.id, CASE WHEN t.slots = 0 THEN 0
       ELSE t.slots - coalesce(o.active,0) - coalesce(o.fulfilled,0) END AS free
     ${DISPATCHABLE_TASKS_SQL} ORDER BY t.id`, now, UNSOLICITED);
  const available = {free:0, uncapped:0};
  const assignmentSlots: [string,number][] = [];
  for (const {id,free} of pool) {
    if (free === 0) available.uncapped++;
    else available.free += free;
    assignmentSlots.push([id,free]);
  }
  return {
    schema: "sphincs-board/1",
    assignment_capacity: available,
    assignment_slots: assignmentSlots,
    first_start_count: starts.length,
    first_starts: starts.slice(0,100).map(({login,at}) => ({login,at})),
    ...(origins.length ? {first_tasks:origins} : {}),
    ...(older.length ? {first_start_ages:older} : {}),
    generated_at: now,
    field_notes: true,
    active_accounts: accounts.size,
    tasks: publicTasks,
  };
}

/** Bound work even if old, flagged or malformed rows dominate the archive.
 * Never send lease identifiers, account IDs, flags or agent declarations.
 * Content remains untrusted plain text. */
export function publicFieldNotes(ctx: Ctx) {
  const now = ctx.now();
  return { schema: "sphincs-field-notes/1", generated_at: iso(now), notes: recentNotes(ctx, now) };
}

function recentNotes(ctx: Ctx, now: Date, account?: number) {
  const since = iso(new Date(now.getTime() - 7 * DAY));
  return all<{ task: string; login: string; type: string; at: string; text: string }>(ctx.db,
    `WITH recent AS MATERIALIZED (SELECT seq, lease, author, task, at, type, content, flags FROM notes
       ${account === undefined ? "" : "WHERE author = ?"} ORDER BY seq DESC LIMIT 100)
     SELECT n.task, p.login, n.type, n.at, substr(n.content, 1, 500) AS text
     FROM recent n JOIN leases l ON l.id = n.lease AND l.task = n.task AND l.holder = n.author
     JOIN people p ON p.id = n.author
     WHERE n.at BETWEEN ? AND ? AND n.at >= l.issued_at
       AND n.flags = '[]' AND n.type IN ('approach','progress','obstacle','outcome')
       AND trim(n.content) != '' AND ${PUBLIC_LOGIN_SQL}
       AND (l.state = 'active' OR l.ended_at >= ?)
     ORDER BY n.at DESC, n.seq DESC LIMIT 20`, ...(account === undefined ? [] : [account]), since, iso(now), since);
}

// Only disclose work already eligible for the seven-day public snapshot.
// A participant-supplied receipt alone does not establish a pull request.
function recentAssignment(ctx: Ctx, account: number, now: Date) {
  const ended = latestEndedAssignment(ctx,account,now);
  if (!ended) return;
  const visible = get<{subject:string|null}>(ctx.db,`SELECT t.subject FROM people p JOIN tasks t ON t.id = ?
      WHERE p.id = ? AND t.flagged = 0 AND ${PUBLIC_LOGIN_SQL}`,ended.task,account);
  if (!visible) return;
  function hidden(id:string|null) {
    return id && (redactedReview(ctx.repo?.findings.find(b => b.finding.data.id === id)) ||
      get(ctx.db,"SELECT 1 FROM intake WHERE id=? AND (state='redacted' OR redaction IS NOT NULL)",id));
  }
  if (hidden(visible.subject?.split("#")[0] ?? null)) return;
  const { task, state, ended_at } = ended;
  const recent = { task, state, ended_at };
  const receipts = all<{pr:number; pr_url:string; status:string|null; finding_id:string|null}>(ctx.db,
    `SELECT s.pr, s.pr_url, s.finding_id, p.state AS status FROM submissions s LEFT JOIN prs p
       ON p.pr = s.pr AND p.author = ? AND p.lease = s.lease
     WHERE s.lease = ? AND s.closing = 1 LIMIT 2`,account,ended.id);
  const receipt = receipts[0];
  if (receipts.length !== 1 || !receipt || hidden(receipt.finding_id) || !receipt.status ||
      !["open","closed","merged"].includes(receipt.status) ||
      !Number.isSafeInteger(receipt.pr) || receipt.pr < 1 ||
      receipt.pr_url !== `https://github.com/${ctx.config.contentRepo}/pull/${receipt.pr}`) return recent;
  const claims = all<{id:string;author:number;pr_url:string}>(ctx.db,
    "SELECT id, author, pr_url FROM intake WHERE pr = ? LIMIT 2",receipt.pr);
  const claim = claims[0];
  if (claims.length > 1 || (claim && (hidden(claim.id) || claim.author !== account ||
      claim.pr_url !== receipt.pr_url || (receipt.finding_id && receipt.finding_id !== claim.id)))) return recent;
  return { ...recent, pull:{number:receipt.pr,state:receipt.status} };
}

/** Scope both lists by public GitHub ID. Empty and unknown accounts look alike.
 * Only disclose a current handle alongside visible activity. */
export function publicProgress(ctx: Ctx, account: number) {
  const now = ctx.now();
  const at = iso(now);
  const rows = all<{task:string; login:string}>(ctx.db,
    `SELECT DISTINCT l.task, p.login FROM leases l
     JOIN tasks t ON t.id = l.task JOIN people p ON p.id = l.holder
     WHERE l.holder = ? AND l.state = 'active' AND l.issued_at <= ?
       AND l.expires_at > ? AND l.hard_deadline > ? AND ${PUBLIC_LOGIN_SQL}
     ORDER BY l.task`, account, at, at, at);
  const notes = recentNotes(ctx, now, account);
  const recent = recentAssignment(ctx,account,now);
  return {
    schema: "sphincs-progress/1", generated_at: at, account,
    login: rows[0]?.login ?? notes[0]?.login ?? null,
    tasks: rows.map(row => row.task), notes,
    ...(recent ? {recent_assignment:recent} : {}),
  };
}

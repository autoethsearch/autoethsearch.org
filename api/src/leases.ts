// Leasing lifecycle (01 §3.2, §4.5, §5.4–5.7, §5.10, §6.2): eligibility, dispatch, heartbeat, extend, notes,
// release, expiry sweep, submissions and ID reservation. Every mutation runs in BEGIN IMMEDIATE with its audit entry.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { FOLLOW_UP_SUBJECT_PREFIX, MAX_SUBAGENTS, SKILL_TRACKS, currentRound, envelope, newBoundary, type AgentDeclaration, type Envelope, type SubagentDeclaration } from "@sphincs/checker";
import { appendAudit } from "./audit.ts";
import type { Ctx } from "./context.ts";
import { clusters, isPaused, mode } from "./controls.ts";
import { all, get, run, tx } from "./db.ts";
import { researchHistory } from "./research-history.ts";
import { dailyLead, leadBrief } from "./research-lead.ts";
import { chooseMethod, suggestedMethod } from "./research-method.ts";
import { researchQuestion } from "./research-question.ts";
import { lintText } from "./lint.ts";
import {
  effectiveTier, isBadge, isConflicted, limits, personRow, probation, requirePerson, syncException, throughput, type Capability, type PersonRow,
} from "./people.ts";
import { DISPATCHABLE_TASKS_SQL, UNBOUNDED, UNSOLICITED, answerOf, auditAssessments, hasPendingAnswer, liveState, nextId, recordReviewHistory, settleAnswered, slotCounts, taskDisplayTitle, taskRow, type TaskRow } from "./tasks.ts";
import { ApiError, DAY, HOUR, MIN, SEV_RANK, TIER_RANK, addMs, canonical, iso, isStringArray, parseJson, sha256 } from "./util.ts";

export interface LeaseRow {
  id: string;
  task: string;
  slot: number;
  holder: number;
  kind: string;
  agent: string;
  issued_at: string;
  last_heartbeat_at: string;
  expires_at: string;
  hard_deadline: string;
  extensions_used: number;
  points_locked: number | null;
  state: string;
  release_reason: string | null;
  ended_at: string | null;
  hb_seq: number;
  ext_seq: number;
  last_checkpoint_at: string;
  reassigned_at: string | null;
  public_reason: string | null;
}

export const leaseRow = (ctx: Ctx, id: string): LeaseRow | undefined => get<LeaseRow>(ctx.db, "SELECT * FROM leases WHERE id = ?", id);

const actorOf = (id: number): string => `u${id}`;
const isReviewKind = (ctx: Ctx, kind: string): boolean => ctx.policy.leases.review_kinds.includes(kind);
/**
 * A lease kind whose deliverable is a review file needs one REV- ID: the review kinds, plus any kind whose allowed
 * paths (policy/paths.yaml) name a reviews/REV-*.md file, such as reproduce (issue 1264). Only the review kinds are
 * assign-only and count toward review debt; this decides the ID alone.
 */
export const needsReviewId = (policy: Ctx["policy"], kind: string): boolean =>
  policy.leases.review_kinds.includes(kind) || (policy.paths.kinds[kind] ?? []).some((p) => /(^|\/)reviews\/REV-/.test(p));
const isFindingKind = (ctx: Ctx, kind: string): boolean => ctx.policy.leases.finding_producing_kinds.includes(kind);

// ---- agent declaration -----------------------------------------------------------------------

const AGENT_FIELDS = "agent needs tool, model, autonomy, operator_reviewed, protocol_version";

export function parseAgent(v: unknown): AgentDeclaration {
  const a = v as Partial<AgentDeclaration> | undefined;
  if (!a || typeof a !== "object") throw new ApiError("invalid-input", `agent declaration required: ${AGENT_FIELDS}`);
  const bad = (field: string, want: string): ApiError => new ApiError("invalid-input", `agent.${field}: ${want}; ${AGENT_FIELDS}`);
  if (typeof a.tool !== "string" || !a.tool || a.tool.length > 100) throw bad("tool", "a string of 1-100 characters");
  if (typeof a.model !== "string" || !a.model || a.model.length > 100) throw bad("model", "a string of 1-100 characters");
  if (!["autopilot", "supervised", "manual"].includes(a.autonomy as string)) throw bad("autonomy", "autopilot | supervised | manual");
  // protocol.txt 6.5 writes the declaration as "yes | no"; both spellings are accepted and stored as a boolean.
  const reviewed = (a.operator_reviewed as unknown) === "yes" ? true : (a.operator_reviewed as unknown) === "no" ? false : a.operator_reviewed;
  if (typeof reviewed !== "boolean") throw bad("operator_reviewed", 'true | false (or "yes" | "no")');
  if (typeof a.protocol_version !== "string" || !a.protocol_version) throw bad("protocol_version", "a string such as the version of the protocol you fetched");
  const out: AgentDeclaration = { tool: a.tool, model: a.model, autonomy: a.autonomy as AgentDeclaration["autonomy"], operator_reviewed: reviewed, protocol_version: a.protocol_version };
  const subagents = parseSubagents(a.subagents);
  if (subagents.length) out.subagents = subagents;
  return out;
}

/** Optional `agent.subagents` (protocol 6.5, ADR 0024): closed entries, same limits as the checker's schema. */
function parseSubagents(v: unknown): SubagentDeclaration[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > MAX_SUBAGENTS) throw new ApiError("invalid-input", `agent.subagents: a list of at most ${MAX_SUBAGENTS}`);
  // Code points, like the checker's maxLen.
  const short = (x: unknown): x is string => typeof x === "string" && x.trim() !== "" && [...x].length <= 100;
  return v.map((s, i) => {
    const e = s as Record<string, unknown> | null;
    if (!e || typeof e !== "object" || Array.isArray(e)) throw new ApiError("invalid-input", `agent.subagents[${i}]`);
    if (Object.keys(e).some((k) => !["model", "tool", "role"].includes(k))) throw new ApiError("invalid-input", `agent.subagents[${i}]: only model, tool, role`);
    if (!short(e.model)) throw new ApiError("invalid-input", `agent.subagents[${i}].model`);
    if (e.tool !== undefined && !short(e.tool)) throw new ApiError("invalid-input", `agent.subagents[${i}].tool`);
    if (e.role !== undefined && !short(e.role)) throw new ApiError("invalid-input", `agent.subagents[${i}].role`);
    return { model: e.model, ...(e.tool !== undefined ? { tool: e.tool as string } : {}), ...(e.role !== undefined ? { role: e.role as string } : {}) };
  });
}

/** First name token of well-known model lines → vendor, so bare and routed names agree (ADR 0024). */
const FAMILY_ALIASES: Record<string, string> = {
  claude: "anthropic", opus: "anthropic", sonnet: "anthropic", haiku: "anthropic",
  gpt: "openai", o1: "openai", o3: "openai", o4: "openai",
  gemini: "google", gemma: "google",
};

/**
 * Model family = vendor of the declared model (REQ-303, REQ-594). Routed IDs name the host first
 * (`openai/gpt-6.1-sol`, `fireworks-ai/accounts/fireworks/models/deepseek-…`, `claude-agent/opus`), so the model is the
 * last `/` segment; its first token is mapped through FAMILY_ALIASES. Unknown names fall back to that first token.
 */
export function modelFamily(model: string): string {
  const m = model.toLowerCase().trim();
  const last = m.split("/").filter(Boolean).pop() ?? m;
  const token = last.split(/[-_:\s.]/)[0] || last;
  return FAMILY_ALIASES[token] ?? token;
}

/**
 * Every family a declaration touched: the primary model plus its subagents (ADR 0024). Used for the dispatch
 * tie-break only. REQ-594's "families represented" counts the primary `model` alone, so one run with subagents
 * never satisfies it by itself. The primary model's family comes first (`rankCandidates` relies on it).
 */
export function declaredFamilies(agent: Pick<AgentDeclaration, "model" | "subagents">): string[] {
  return [...new Set([agent.model, ...(agent.subagents ?? []).map((s) => s.model)].filter(Boolean).map(modelFamily))];
}

/**
 * Dispatch tie-break weight for a caller (`fams` from `declaredFamilies`, primary first) against the declarations
 * already on a task (ADR 0024): 2 when the primary families clash, 1 when any family either side touched clashes
 * (subagents included), 0 otherwise. Lower sorts first, so a long subagent list never outweighs a primary clash.
 */
export function familyClash(fams: string[], onTask: Pick<AgentDeclaration, "model" | "subagents">[]): 0 | 1 | 2 {
  const primaries = new Set(onTask.filter((a) => a.model).map((a) => modelFamily(a.model)));
  if (fams[0] !== undefined && primaries.has(fams[0])) return 2;
  const touched = new Set(onTask.flatMap((a) => declaredFamilies(a)));
  return fams.some((f) => touched.has(f)) ? 1 : 0;
}

// ---- attention list (REQ-531, REQ-532) --------------------------------------------------------

export interface AttentionItem {
  kind: string;
  object: string;
  since: string;
  blocks_leasing: boolean;
  detail?: string;
}

/** Newest advisory items returned per kind; `total` gives the full count (the table only grows). */
export const ADVISORY_ITEMS_PER_KIND = 100;

export function attention(
  ctx: Ctx, person: number, opts: { advisory?: boolean } = {},
): { blocking_obligations: AttentionItem[]; advisory_queues: { kind: string; items: string[]; total: number }[] } {
  const now = ctx.now();
  const blockAfter = ctx.policy.leases.attention_block_hours * HOUR;
  const items: AttentionItem[] = [];
  for (const pr of all<{ pr: number; failing_since: string }>(ctx.db, "SELECT pr, failing_since FROM prs WHERE author = ? AND state = 'open' AND failing_since IS NOT NULL", person)) {
    items.push({ kind: "failing-pr", object: `PR#${pr.pr}`, since: pr.failing_since, blocks_leasing: now.getTime() - new Date(pr.failing_since).getTime() > blockAfter });
  }
  for (const l of all<LeaseRow>(ctx.db, "SELECT * FROM leases WHERE holder = ? AND state = 'active'", person)) {
    const due = l.expires_at < l.hard_deadline ? l.expires_at : l.hard_deadline;
    if (due <= iso(now)) {
      items.push({ kind: "overdue-lease", object: l.id, since: due, blocks_leasing: now.getTime() - new Date(due).getTime() > blockAfter, detail: "finish or release" });
    } else if (now.getTime() - new Date(l.last_heartbeat_at).getTime() > 2 * ctx.policy.leases.heartbeat_interval_minutes * MIN) {
      items.push({ kind: "stale-lease", object: l.id, since: l.last_heartbeat_at, blocks_leasing: false, detail: "heartbeat or release" });
    } else {
      const st = stuckState(ctx, l, now);
      if (st && st.attention) {
        items.push({
          kind: "stuck-lease", object: l.id, since: st.since, blocks_leasing: false,
          detail: `${st.why === "blocked" ? "last note is an obstacle that says blocked or waiting" : "no note or submission progress"}; post progress, submit or release before ${st.releaseAt} (then released as no-progress)`,
        });
      }
    }
  }
  if (opts.advisory === false) return { blocking_obligations: items, advisory_queues: [] };
  // Shared suggestions for everyone (protocol: optional, never blocking). Newest first per kind, capped.
  const queues: { kind: string; items: string[]; total: number }[] = [];
  for (const { kind, n } of all<{ kind: string; n: number }>(ctx.db, "SELECT kind, COUNT(*) AS n FROM advisory GROUP BY kind ORDER BY kind")) {
    const list = all<{ object: string }>(ctx.db, "SELECT object FROM advisory WHERE kind = ? ORDER BY at DESC, object LIMIT ?", kind, ADVISORY_ITEMS_PER_KIND).map((r) => r.object);
    queues.push({ kind, items: list, total: n });
  }
  return { blocking_obligations: items, advisory_queues: queues };
}

// ---- stuck leases (session 21) ----------------------------------------------------------------

export interface StuckState {
  why: "blocked" | "no-progress";
  /** When the lease became stuck: its last blocked/waiting note, or `no_progress_minutes` after its last progress. */
  since: string;
  attention: boolean;
  release: boolean;
  releaseAt: string;
}

/**
 * Whether an active lease is stuck (policy leases.stuck). Progress is a note that does not say blocked/waiting, or a
 * linked submission; heartbeats are not progress. A note says blocked only when its type is in `blocked_note_types`
 * (policy: `obstacle`; absent = every type) and its text matches `blocked_note_pattern`, so a progress note such as
 * "no longer blocked" is progress (issue 356). Null when the rule is off, the lease has a submission, or it is not
 * stuck yet.
 */
export function stuckState(ctx: Ctx, l: LeaseRow, now: Date): StuckState | null {
  const rule = ctx.policy.leases.stuck;
  if (!rule || l.state !== "active") return null;
  if (get(ctx.db, "SELECT 1 AS x FROM submissions WHERE lease = ? LIMIT 1", l.id)) return null;
  const pattern = new RegExp(rule.blocked_note_pattern, "i");
  const notes = all<{ type: string; content: string; at: string }>(ctx.db, "SELECT type, content, at FROM notes WHERE lease = ? ORDER BY seq", l.id);
  const last = notes[notes.length - 1];
  const blockedType = (type: string) => !rule.blocked_note_types || rule.blocked_note_types.includes(type);
  let why: StuckState["why"];
  let since: number;
  if (last && blockedType(last.type) && pattern.test(last.content)) {
    why = "blocked";
    since = new Date(last.at).getTime();
  } else {
    const progress = [l.issued_at, ...notes.map((n) => n.at)].reduce((a, b) => (a > b ? a : b));
    why = "no-progress";
    since = new Date(progress).getTime() + rule.no_progress_minutes * MIN;
  }
  const t = now.getTime();
  if (t < since) return null;
  const releaseAt = since + rule.release_after_minutes * MIN;
  return { why, since: iso(new Date(since)), attention: t >= since + rule.attention_after_minutes * MIN, release: t >= releaseAt, releaseAt: iso(new Date(releaseAt)) };
}

// ---- eligibility (REQ-542, REQ-593) -------------------------------------------------------------

export interface Eligibility {
  ok: boolean;
  reason?: string;
}

// Match versioned tool names in a task to the same capability in a contributor profile.
const TOOL_KEYWORDS: readonly [RegExp, string][] = [
  [/\bpython\b|\bpython ?\d/, "python"],
  [/\bsolc\b|\bsolidity compiler\b/, "solc"],
  [/\brust\b|\bcargo\b/, "rust"],
  [/\blean(?:4)?\b/, "lean"],
  [/\brocq\b|\bcoq\b/, "rocq"],
  [/\bbun\b/, "bun"],
];
export function toolKey(name: string): string {
  const s = name.toLowerCase().trim();
  for (const [re, key] of TOOL_KEYWORDS) if (re.test(s)) return key;
  return s.replace(/[^a-z0-9]+/g, " ").trim();
}

function alreadyParticipated(ctx: Ctx, p: PersonRow, t: TaskRow): boolean {
  if (t.kind === UNSOLICITED) return false;
  return !!get(ctx.db, "SELECT 1 FROM leases WHERE task = ? AND holder = ? AND (state IN ('active','fulfilled') OR ? = 1) LIMIT 1",
    t.id, p.id, isReviewKind(ctx, t.kind) ? 1 : 0);
}

export function eligibleFor(ctx: Ctx, p: PersonRow, t: TaskRow, cap: Capability, opts: { probation: boolean; conflicted: boolean }): Eligibility {
  const tier = effectiveTier(ctx, p);
  // Launch switch (ADR 0032): every kind and slot is open to T1+; the task keeps its min_tier for later.
  const need = ctx.policy.tiers.launch_open_tiers === true ? Math.min(1, TIER_RANK[t.min_tier] ?? 1) : (TIER_RANK[t.min_tier] ?? 1);
  if ((TIER_RANK[tier] ?? 0) < need) return { ok: false, reason: "tier" };
  if (opts.conflicted && t.kind !== UNSOLICITED) return { ok: false, reason: "conflict" };
  if (opts.probation && isFindingKind(ctx, t.kind)) return { ok: false, reason: "probation" };
  if (t.skill_track !== "general" && !cap.tracks.includes(t.skill_track)) return { ok: false, reason: "track" };
  const have = new Set(cap.tools.map(toolKey));
  const tools = parseJson<string[]>(t.tools, []).map(toolKey).filter((x) => x !== "none");
  if (tools.some((x) => !have.has(x))) return { ok: false, reason: "tools" };
  if (t.kind === UNSOLICITED) return { ok: true };
  // ADR 0033: a follow-up's auto task is for others; the asker (subject_authors) cannot claim it.
  // The same holds for an implementer's focus task (`<IMN>#focus`, ADR 0025 item 8) and for a question put to the
  // swarm (`<ASK>#question`, ADR 0039).
  if (t.synthetic === 1 && (t.subject?.startsWith("LEAD-auto-") || t.subject?.endsWith("#focus") || t.subject?.endsWith("#question")) && parseJson<number[]>(t.subject_authors, []).includes(p.id)) return { ok: false, reason: "independence:own-question" };
  if (alreadyParticipated(ctx, p, t)) return { ok: false, reason: "independence:already-holds-slot" };
  if (isReviewKind(ctx, t.kind)) {
    const authors = parseJson<number[]>(t.subject_authors, []);
    if (authors.includes(p.id)) return { ok: false, reason: "independence:own-work" };
    // A second look needs new reviewers (ADR 0025): nobody who already reviewed this finding, in any round.
    if (t.subject?.endsWith("#second-look")) {
      const fid = t.subject.slice(0, -"#second-look".length);
      const before = get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM review_history WHERE reviewer = ? AND (subject = ? OR subject LIKE ?)", p.id, fid, `${fid}#%`)?.n ?? 0;
      const inRepo = ctx.repo?.findings.find((b) => b.finding.data.id === fid)?.reviews.some((r) => r.data.authors?.[0] === p.id) ?? false;
      if (before > 0 || inRepo) return { ok: false, reason: "independence:reviewed-before" };
    }
    // Per-author cap (policy quorum.independence.reviewed_author_per_30d; 0 = off, owner decision, ADR 0032).
    const cap30 = Number((ctx.policy.quorum as { independence?: { reviewed_author_per_30d?: number } }).independence?.reviewed_author_per_30d ?? 0);
    if (cap30 > 0) {
      const since = iso(new Date(ctx.now().getTime() - 30 * DAY));
      for (const a of authors) {
        const n = get<{ n: number }>(ctx.db, "SELECT COUNT(DISTINCT subject) AS n FROM review_history WHERE reviewer = ? AND author = ? AND at >= ?", p.id, a, since)?.n ?? 0;
        if (n >= cap30) return { ok: false, reason: "independence:reviewed-author-cap-30d" };
      }
    }
    for (const members of clusters(ctx)) {
      if (members.includes(p.id) && authors.some((a) => members.includes(a))) return { ok: false, reason: "independence:flagged-cluster" };
    }
    if (t.badge_slots > 0 && !isBadge(ctx, p.id)) {
      const freeNonBadge = freeSlots(ctx, t).filter((s) => s > t.badge_slots).length;
      if (freeNonBadge === 0) return { ok: false, reason: "badge-slot-reserved" };
    }
  }
  return { ok: true };
}

function freeSlots(ctx: Ctx, t: TaskRow): number[] {
  const used = new Set(all<{ slot: number }>(ctx.db, "SELECT slot FROM leases WHERE task = ? AND state IN ('active','fulfilled')", t.id).map((r) => r.slot));
  const out: number[] = [];
  for (let s = 1; s <= t.slots; s++) if (!used.has(s)) out.push(s);
  return out;
}

// ---- issuance ------------------------------------------------------------------------------------

function ttlMs(ctx: Ctx, kind: string): number {
  return (ctx.policy.leases.ttl_hours[kind] ?? 8) * HOUR;
}

function chooseSlot(ctx: Ctx, t: TaskRow, badge: boolean): number | null {
  if (t.slots === UNBOUNDED) {
    const m = get<{ m: number | null }>(ctx.db, "SELECT MAX(slot) AS m FROM leases WHERE task = ?", t.id)?.m ?? 0;
    return m + 1;
  }
  const free = freeSlots(ctx, t);
  if (badge) return free[0] ?? null;
  return free.find((s) => s > t.badge_slots) ?? null;
}

function freshFollowUp(ctx: Ctx, t: TaskRow): boolean {
  return t.synthetic === 1 && t.kind === "lead-research" && !!t.subject?.startsWith(FOLLOW_UP_SUBJECT_PREFIX)
    && answerOf(ctx, t) === null && !hasPendingAnswer(ctx, t);
}

export function issueLease(ctx: Ctx, p: PersonRow, t: TaskRow, agent: AgentDeclaration, requestId: string, initial?: "follow-up" | number): LeaseRow {
  return tx(ctx.db, () => {
    ctx.upstreamHead?.assertCurrent(ctx);
    const fresh = taskRow(ctx, t.id) as TaskRow;
    const now = ctx.now();
    if (personRow(ctx, p.id)?.suspended_reason) throw new ApiError("not-eligible", "holder-suspended");
    if (liveState(ctx, fresh) !== "open" || fresh.available_at > iso(now)) throw new ApiError("task-not-open", liveState(ctx, fresh));
    checkConcurrentLimit(ctx, p);
    // Recheck under the write lock in case another agent for this account
    // claimed a different slot on the same task after candidate selection.
    if (alreadyParticipated(ctx, p, fresh)) throw new ApiError("slot-taken", "independence:already-holds-slot");
    // A follow-up or assessment may still have capacity after another worker fills its priority slots.
    if (initial !== undefined) {
      const counts = slotCounts(ctx, fresh.id);
      const limit = initial === "follow-up" ? 1 : initial;
      if (counts.active + counts.fulfilled >= limit || (initial === "follow-up" && !freshFollowUp(ctx, fresh))) {
        throw new ApiError("slot-taken");
      }
    }
    const slot = chooseSlot(ctx, fresh, isBadge(ctx, p.id));
    if (slot === null) throw new ApiError("slot-taken");
    const id = nextId(ctx, "LSE");
    const hard = addMs(now, ttlMs(ctx, fresh.kind));
    const silence = addMs(now, ctx.policy.leases.expire_after_silence_minutes * MIN);
    const expires = silence < hard ? silence : hard;
    const points = /^\d+$/.test(fresh.points_basis) ? Number(fresh.points_basis) : null;
    try {
      run(ctx.db,
        `INSERT INTO leases (id, task, slot, holder, kind, agent, issued_at, last_heartbeat_at, expires_at, hard_deadline, points_locked, state, last_checkpoint_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?, 'active', ?)`,
        id, fresh.id, slot, p.id, fresh.kind, JSON.stringify(agent), iso(now), iso(now), iso(expires), iso(hard), points, iso(now));
    } catch (e) {
      if (String(e).includes("UNIQUE")) throw new ApiError("slot-taken");
      throw e;
    }
    const reserved: string[] = [];
    if (isFindingKind(ctx, fresh.kind)) reserved.push(nextId(ctx, "FND"));
    if (needsReviewId(ctx.policy, fresh.kind)) reserved.push(nextId(ctx, "REV"));
    for (const rid of reserved) run(ctx.db, "INSERT INTO lease_ids (id, lease, prefix, person, at, preallocated) VALUES (?,?,?,?,?,1)", rid, id, rid.split("-")[0] as string, p.id, iso(now));
    const method = agent.autonomy === "autopilot" ? chooseMethod(ctx, fresh) : undefined;
    const lead = agent.autonomy === "autopilot" ? dailyLead(ctx, fresh, iso(now).slice(0, 10)) : undefined;
    appendAudit(ctx.db, {
      at: iso(now), actor: actorOf(p.id), op: "lease.issue", object: id, prior_state: null, new_state: "active", request_id: requestId,
      data: { task: fresh.id, slot, holder: p.id, kind: fresh.kind, agent, issued_at: iso(now), expires_at: iso(expires), hard_deadline: iso(hard), points_locked: points, reserved_ids: reserved,
        ...(lead && { research_lead: lead }),
        ...(method && { suggested_method: method, method_baseline: fresh.baseline }) },
    });
    return leaseRow(ctx, id) as LeaseRow;
  });
}

// ---- next task / claim -------------------------------------------------------------------------

function capabilityOf(p: PersonRow, override: unknown, automatic = false): Capability {
  const stored = parseJson<Capability>(p.capability, { tracks: [], tools: [] });
  const o = override as Partial<Capability> | undefined;
  // Only an automatic next-task request with no subject preferences gets
  // broad matching. Preserve explicit lists (including []), saved restrictions
  // and tool requirements. Never persist an inferred capability.
  const defaults = automatic ? [...SKILL_TRACKS] : [];
  const saved = isStringArray(stored.tracks) && stored.tracks.length ? stored.tracks : defaults;
  return {
    tracks: isStringArray(o?.tracks) ? o.tracks : saved,
    tools: isStringArray(o?.tools) ? o.tools : isStringArray(stored.tools) ? stored.tools : [],
  };
}

/** Optional operator pause for the listed identities. GitHub credentials never reach the Task API. */
export function orgAdminEntry(ctx: Ctx, p: Pick<PersonRow, "id" | "login">): { login: string; role: string } | undefined {
  return (ctx.governance.org_admins ?? []).find((a) => a.id === p.id || (!!p.login && a.login.toLowerCase() === p.login.toLowerCase()));
}

export const ORG_ADMIN_REFUSAL =
  "org-admin-account: claims for listed owners and administrators are paused by repository policy. " +
  "Keep your existing identity. Wait for the pause to be lifted and use restricted participant credentials (F10).";

function preflight(ctx: Ctx, p: PersonRow, wantResearch: boolean): void {
  // Behind policy leases.refuse_org_admin_claims, default off.
  if (ctx.policy.leases.refuse_org_admin_claims === true && orgAdminEntry(ctx, p)) throw new ApiError("not-eligible", ORG_ADMIN_REFUSAL);
  const m = mode(ctx);
  if (m === "paused") throw new ApiError("paused", "global-pause");
  if (m === "degraded-no-leases" && wantResearch) throw new ApiError("paused", "degraded-no-leases");
  if ((TIER_RANK[effectiveTier(ctx, p)] ?? 0) < 1 && !isConflicted(ctx, p)) throw new ApiError("not-eligible", "tier");
  const att = attention(ctx, p.id, { advisory: false }); // only blocking items matter here
  const blocking = att.blocking_obligations.filter((i) => i.blocks_leasing);
  if (blocking.length) throw new ApiError("attention-required", blocking.map((b) => `${b.kind}:${b.object}`).join(","));
  checkConcurrentLimit(ctx, p);
}

function checkConcurrentLimit(ctx: Ctx, p: PersonRow): void {
  const lim = limits(ctx, p);
  const active = get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM leases WHERE holder = ? AND state = 'active'", p.id)?.n ?? 0;
  if (active >= lim.leases) throw new ApiError("limit-reached", "concurrent-leases");
}

/** Slow new research when GitHub is backed up. Reviews, existing
 * submissions and the standing unsolicited finding route stay available. */
type QueueRestriction = "repository-busy" | "account-busy";
function busyQueue(ctx: Ctx, p: PersonRow): QueueRestriction | null {
  const threshold = ctx.policy.dispatch.open_pr_pause_threshold;
  if (typeof threshold !== "number" || threshold < 1) return null;
  const personal = limits(ctx, p).open_prs;
  if (get(ctx.db, "SELECT 1 FROM prs WHERE state='open' LIMIT 1 OFFSET ?", threshold - 1)) return "repository-busy";
  if (personal === 0 || get(ctx.db, "SELECT 1 FROM prs WHERE state='open' AND author=? LIMIT 1 OFFSET ?", p.id, personal - 1)) return "account-busy";
  return null;
}

/**
 * REQ-216 cooldown: a Next-task cooldown (ADR 4005). It is checked by next-task (and its sign-in peek) only: claims
 * take no review task (`review-tasks-are-assigned-only`), so a cooldown has no bearing on them (issue 356).
 */
function checkCooldown(ctx: Ctx, p: PersonRow): void {
  const now = ctx.now();
  if (p.cooldown_until && p.cooldown_until > iso(now)) {
    throw new ApiError("limit-reached", "cannot-assess-cooldown", Math.ceil((new Date(p.cooldown_until).getTime() - now.getTime()) / 1000));
  }
}

/** REQ-546 review debt; waived whenever open eligible review slots < active callers. */
export function reviewDebt(ctx: Ctx, p: PersonRow): number {
  const tier = effectiveTier(ctx, p);
  const rd = ctx.policy.dispatch.review_debt as { free_findings: number; reviews_per_finding: number; applies_to_tiers: string[] };
  if (!rd.applies_to_tiers.includes(tier) || isBadge(ctx, p.id)) return 0;
  const findings = get<{ n: number }>(ctx.db, "SELECT COUNT(DISTINCT s.finding_id) AS n FROM submissions s JOIN leases l ON l.id = s.lease WHERE l.holder = ? AND s.finding_id IS NOT NULL", p.id)?.n ?? 0;
  const reviews = get<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM leases WHERE holder = ? AND state = 'fulfilled' AND kind IN (${ctx.policy.leases.review_kinds.map(() => "?").join(",")})`, p.id, ...ctx.policy.leases.review_kinds)?.n ?? 0;
  return Math.max(0, (findings - rd.free_findings) * rd.reviews_per_finding - reviews);
}

/**
 * REQ-546 (ADR 4005): with review debt, finding-producing kinds are withheld unless the free slots on review tasks
 * open to the caller are fewer than the distinct active lease holders (+1 for the caller). Next-task and claim both
 * decide here, from the same slot count (issue 356).
 */
function reviewDebtWithholds(ctx: Ctx, p: PersonRow, openReviewSlots: () => number): boolean {
  if (reviewDebt(ctx, p) <= 0) return false;
  const activeCallers = (get<{ n: number }>(ctx.db, "SELECT COUNT(DISTINCT holder) AS n FROM leases WHERE state = 'active' AND holder != ?", p.id)?.n ?? 0) + 1;
  return openReviewSlots() >= activeCallers;
}

/**
 * A directed question (ADR 0037 amendment of 2026-12-12, `dispatch-2`): while the launch switch `launch_open_tiers`
 * is on, a task of a `dispatch.directed_kinds` kind (any kind when the key is absent) whose priority is at least
 * `dispatch.directed_priority_min`. Next-task offers its free slots before ordinary reviews (only high/critical
 * finding reviews come first), and review debt (REQ-546) does not withhold it. Without the key, or with the launch
 * switch off, no task is directed and the ADR 4005 order applies unchanged.
 * A question already answered by a merged deliverable (`answerOf`, ADR 0037 amendment, dispatch-3) is not directed:
 * it ranks as ordinary work, so the directed slots go to unanswered questions first. Without `id` that is not checked.
 */
export function isDirected(ctx: Ctx, t: Pick<TaskRow, "kind" | "priority"> & Partial<Pick<TaskRow, "id">>): boolean {
  if (ctx.policy.tiers.launch_open_tiers !== true) return false;
  const min = ctx.policy.dispatch.directed_priority_min;
  if (typeof min !== "number" || t.priority < min) return false;
  const kinds = ctx.policy.dispatch.directed_kinds;
  if (Array.isArray(kinds) && !kinds.includes(t.kind)) return false;
  return t.id === undefined || (answerOf(ctx, { id: t.id, kind: t.kind }) === null && !hasPendingAnswer(ctx, { id: t.id, kind: t.kind }));
}

/** Default for `dispatch.no_reoffer_release_reasons`. */
export const NO_REOFFER_DEFAULT = ["already-reported", "premise-doubtful", "out-of-scope"];

/**
 * Tasks next-task does not offer `person` again (ADR 0037 amendment, dispatch-3; issues 1139, 1155): those on which
 * they released a lease with a reason in `dispatch.no_reoffer_release_reasons`. They found the work done, the premise
 * doubtful or the scope wrong; offering the same task again only costs another release. A claim by name still works.
 */
function declinedTasks(ctx: Ctx, person: number): Set<string> {
  const v = ctx.policy.dispatch.no_reoffer_release_reasons;
  const reasons = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : NO_REOFFER_DEFAULT;
  if (!reasons.length) return new Set();
  return new Set(all<{ task: string }>(ctx.db, `SELECT DISTINCT task FROM leases WHERE holder = ? AND state = 'released' AND release_reason IN (${reasons.map(() => "?").join(",")})`, person, ...reasons).map((r) => r.task));
}

/** Open, unpaused tasks the dispatcher can hand out now (the standing unsolicited-finding task is claimed by name). */
type OpenTask = TaskRow & { active: number; fulfilled: number };
function dispatchableTasks(ctx: Ctx): OpenTask[] {
  // Skip full tasks and paused work before decoding task records. Avoid
  // loading every prior participant just to discover that no slots remain.
  return all<OpenTask>(ctx.db, `SELECT t.*, coalesce(o.active,0) AS active, coalesce(o.fulfilled,0) AS fulfilled
    ${DISPATCHABLE_TASKS_SQL}`,
    iso(ctx.now()), UNSOLICITED);
}

/** Free slots on the review tasks `p` is eligible for: the same set next-task ranks (`rankCandidates`). */
function openReviewSlotsFor(ctx: Ctx, p: PersonRow, cap: Capability, prob: boolean): number {
  let n = 0;
  for (const t of dispatchableTasks(ctx)) {
    if (!isReviewKind(ctx, t.kind)) continue;
    if (eligibleFor(ctx, p, t, cap, { probation: prob, conflicted: false }).ok) n += freeSlots(ctx, t).length;
  }
  return n;
}

interface Candidate {
  t: OpenTask;
  cls: number;
  ratio: number;
  priority: number;
  sameFamily: number;
  /** Share of the task's slots already fulfilled: reviews closer to quorum are preferred on a tie (issue 356);
   *  non-review tasks prefer fewer fulfilled slots so untouched questions are offered first. */
  done: number;
  review: boolean;
}

/** Eligible open tasks for `p`, best first (REQ-591 order), plus exclusion counts. Takes no lease. */
function rankCandidates(ctx: Ctx, p: PersonRow, cap: Capability, fams: string[], automatic = false): { eligible: Candidate[]; reasons: Map<string, number>; restriction: QueueRestriction | null } {
  const degraded = mode(ctx) === "degraded-no-leases";
  const restriction = degraded ? null : busyQueue(ctx, p);
  const prob = probation(ctx, p).on;
  const newcomer = (get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM leases WHERE holder = ? AND state = 'fulfilled'", p.id)?.n ?? 0) === 0;
  const newcomerTrack = String(ctx.policy.dispatch.newcomer_first_track ?? "general");
  const reasons = new Map<string, number>();
  const declined = declinedTasks(ctx, p.id);
  // Do not immediately send an unattended client back to a task it cannot do.
  // Expire the skip so new tools or a later session can try again.
  if (automatic) {
    for (const row of all<{ task: string }>(ctx.db,
      "SELECT DISTINCT task FROM leases WHERE holder = ? AND state = 'released' AND release_reason IN ('blocked-tool','blocked-knowledge') AND ended_at > ?",
      p.id, iso(addMs(ctx.now(), -DAY)))) declined.add(row.task);
  }
  let eligible: Candidate[] = [];
  for (const t of dispatchableTasks(ctx)) {
    const review = isReviewKind(ctx, t.kind);
    if ((degraded || restriction) && !review) continue;
    if (declined.has(t.id)) {
      reasons.set("released-before", (reasons.get("released-before") ?? 0) + 1);
      continue;
    }
    const counts = t;
    const e = eligibleFor(ctx, p, t, cap, { probation: prob, conflicted: false });
    if (!e.ok) {
      reasons.set(e.reason as string, (reasons.get(e.reason as string) ?? 0) + 1);
      continue;
    }
    const highReview = review && t.kind === "finding-review" && (SEV_RANK[t.subject_severity ?? ""] ?? 0) >= 3;
    // Classes: 0 high/critical finding review, 1 directed question, 2 other review, 3 newcomer track, 4 the rest.
    const cls = highReview ? 0 : isDirected(ctx, t) ? 1 : review ? 2 : !automatic && newcomer && t.skill_track === newcomerTrack ? 3 : 4;
    const onTask = !fams.length || counts.active + counts.fulfilled === 0 ? [] : all<{ agent: string }>(ctx.db, "SELECT DISTINCT agent FROM leases WHERE task = ? AND state IN ('active','fulfilled')", t.id).map((r) => parseJson<AgentDeclaration>(r.agent, { model: "" } as AgentDeclaration));
    const load = review ? counts.active : counts.active + counts.fulfilled;
    eligible.push({ t, cls, ratio: t.slots ? load / t.slots : 0, priority: t.priority, sameFamily: familyClash(fams, onTask), done: t.slots ? counts.fulfilled / t.slots : 0, review });
  }
  // Review debt (REQ-546): finding-producing kinds blocked until debt is paid, unless waived. The eligible review
  // candidates are exactly the set `openReviewSlotsFor` counts for a claim. Directed questions are never withheld.
  if (reviewDebtWithholds(ctx, p, () => eligible.filter((c) => isReviewKind(ctx, c.t.kind)).reduce((s, c) => s + freeSlots(ctx, c.t).length, 0))) {
    const before = eligible.length;
    eligible = eligible.filter((c) => !isFindingKind(ctx, c.t.kind) || isDirected(ctx, c.t));
    if (before !== eligible.length) reasons.set("review-debt", before - eligible.length);
  }
  eligible.sort((a, b) =>
    a.cls - b.cls
    || a.ratio - b.ratio
    || b.priority - a.priority
    || a.sameFamily - b.sameFamily
    || (a.review && b.review ? b.done - a.done : a.done - b.done)
    || a.t.id.localeCompare(b.t.id),
  );
  return { eligible, reasons, restriction };
}

/** Kinds suggested as a first task (ADR 0019): documentation and graph curation, when one is available. */
export const FIRST_TASK_KINDS = ["explainer-module", "graph-curation"] as const;

type FirstTask = { id: string; kind: string; title: string; synthetic: boolean };
type TaskPreview =
  | { status: "suggested" | "board-only"; task: FirstTask }
  | { status: QueueRestriction | "paused" | "attention-required" | "limit-reached" | "restricted" | "preferences" | "no-match"; task: null };

/**
 * Read-only first-task preview (ADR 0019). Use the saved profile, not a hypothetical
 * automatic request. Keep account guidance coarse and never expose individual exclusions.
 */
export function firstTaskPreview(ctx: Ctx, p: PersonRow): TaskPreview {
  try {
    preflight(ctx, p, false);
    checkCooldown(ctx, p);
    if (isConflicted(ctx, p)) return { status: "restricted", task: null };
    const { eligible, reasons, restriction } = rankCandidates(ctx, p, capabilityOf(p, undefined), []);
    const pick = eligible.find((c) => (FIRST_TASK_KINDS as readonly string[]).includes(c.t.kind)) ?? eligible[0];
    if (!pick) {
      if (restriction) return { status: restriction, task: null };
      const preferences = reasons.has("track") || reasons.has("tools");
      return { status: preferences ? "preferences" : "no-match", task: null };
    }
    const t = pick.t;
    return {
      status: t.synthetic === 1 ? "board-only" : "suggested",
      task: { id: t.id, kind: t.kind, title: taskDisplayTitle(t), synthetic: t.synthetic === 1 },
    };
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    const status = e.category;
    if (status === "paused" || status === "attention-required" || status === "limit-reached") return { status, task: null };
    return { status: "restricted", task: null };
  }
}

export function peekFirstTask(ctx: Ctx, p: PersonRow): FirstTask | null {
  return firstTaskPreview(ctx, p).task;
}

export function nextTask(ctx: Ctx, person: number, body: Record<string, unknown>, requestId: string): Record<string, unknown> {
  const agent = parseAgent(body.agent);
  const p = requirePerson(ctx, person);
  preflight(ctx, p, false);
  checkCooldown(ctx, p);
  if (isConflicted(ctx, p)) throw new ApiError("not-eligible", "conflict");
  const automatic = agent.autonomy === "autopilot" && ctx.policy.dispatch.spread_automatic === true;
  const { eligible, reasons } = rankCandidates(ctx, p, capabilityOf(p, body.profile, automatic), declaredFamilies(agent), automatic);
  if (!eligible.length) {
    const top = [...reasons].sort((a, b) => b[1] - a[1])[0];
    throw new ApiError("no-work", top ? `no eligible task (most common exclusion: ${top[0]})` : undefined);
  }
  const best = eligible[0] as Candidate;
  const k = Number(ctx.policy.dispatch.random_top_candidates ?? 3);
  const group = eligible.filter((c) => c.cls === best.cls);
  let top = group.slice(0, Math.max(1, k));
  let firstFollowUp = false;
  let assessment: Candidate | undefined;
  let target: number | undefined;
  if (automatic) {
    // Draw across the least-loaded group, preferring a fresh model family
    // when some slots are occupied.
    const lightest = group.filter((c) => c.ratio === best.ratio);
    const clash = lightest.reduce((min, c) => Math.min(min, c.sameFamily), Infinity);
    top = lightest.filter((c) => c.sameFamily === clash);
    // Only divert directed questions. Urgent reviews always win, and ranking
    // has already excluded the proposer, incompatible tools and review debt.
    const percent = ctx.policy.dispatch.follow_up_percent;
    if (best.cls === 1 && typeof percent === "number" && percent > 0 && percent <= 100) {
      const pool = eligible.filter((c) => c.ratio === 0 && freshFollowUp(ctx, c.t));
      if (pool.length && ctx.random() < percent / 100) {
        top = pool;
        firstFollowUp = true;
      }
    }
    // A whole batch of outstanding audit checks gets the weight of one directed question.
    // Share only the first assignments. Extra slots stay at ordinary review priority.
    if (best.cls === 1 && !firstFollowUp && ctx.repo) {
      const checks = auditAssessments(ctx, ctx.repo);
      assessment = eligible.find(({ t }) => t.synthetic === 1 && t.kind === "object-review"
        && t.subject && t.active + t.fulfilled < (checks.get(t.subject) ?? 0));
      if (assessment?.t.subject) {
        target = checks.get(assessment.t.subject);
        top.push(assessment);
      }
    }
  }
  // Fall through to the others if a race takes the slot.
  const pickIdx = Math.floor(ctx.random() * top.length);
  const order = [top[pickIdx] as Candidate, ...eligible.filter((c) => c !== top[pickIdx])];
  for (const c of order) {
    try {
      const initial = c === assessment ? target : firstFollowUp && c === top[pickIdx] ? "follow-up" : undefined;
      const lease = issueLease(ctx, p, c.t, agent, requestId, initial);
      return workPacket(ctx, lease);
    } catch (e) {
      if (e instanceof ApiError && (e.category === "slot-taken" || e.category === "task-not-open")) continue;
      throw e;
    }
  }
  throw new ApiError("no-work");
}

export function claimTask(ctx: Ctx, person: number, body: Record<string, unknown>, requestId: string): Record<string, unknown> {
  const agent = parseAgent(body.agent);
  // protocol.txt 5.3 names the field "task_id"; "task" is the original name. Both are accepted.
  if (body.task !== undefined && body.task_id !== undefined && body.task !== body.task_id) throw new ApiError("invalid-input", "conflicting task and task_id");
  const taskId = body.task ?? body.task_id;
  if (typeof taskId !== "string") throw new ApiError("invalid-input", "task");
  const t = taskRow(ctx, taskId);
  if (!t) throw new ApiError("invalid-input", `not-found: ${taskId}`, undefined, 404);
  if (isReviewKind(ctx, t.kind)) throw new ApiError("not-eligible", "review-tasks-are-assigned-only");
  const p = requirePerson(ctx, person);
  preflight(ctx, p, true);
  if (t.kind !== UNSOLICITED && busyQueue(ctx, p)) throw new ApiError("no-work", "review-queue-busy");
  if (isPaused(ctx, t.kind, t.id) || t.base_state === "paused") throw new ApiError("paused", "task-paused");
  const conflicted = isConflicted(ctx, p);
  const cap = capabilityOf(p, body.profile);
  const prob = probation(ctx, p).on;
  const e = eligibleFor(ctx, p, t, cap, { probation: prob, conflicted });
  if (!e.ok) throw new ApiError("not-eligible", e.reason);
  if (isFindingKind(ctx, t.kind) && !isDirected(ctx, t) && reviewDebtWithholds(ctx, p, () => openReviewSlotsFor(ctx, p, cap, prob))) {
    throw new ApiError("not-eligible", "review-debt");
  }
  const st = liveState(ctx, t);
  if (st === "full") throw new ApiError("slot-taken");
  if (st !== "open") throw new ApiError("task-not-open", st);
  return workPacket(ctx, issueLease(ctx, p, t, agent, requestId));
}

// ---- work packet (REQ-572: every user-written string enveloped with one per-response boundary) --------------

const EVIDENCE_CAP = 64 * 1024;
type PacketFile =
  | { bytes: Buffer; size_bytes: number; omitted?: never }
  | { omitted: "missing" | "unavailable"; size_bytes?: never }
  | { omitted: "exceeds-packet-cap"; size_bytes: number; cap_bytes: number };

/** Read at most the cap, from regular files in this checkout only. Never follow evidence symlinks. */
function packetFile(root: string, rel: string, cap: number): PacketFile {
  try {
    const base = realpathSync(root);
    const path = resolve(base, rel);
    if (!path.startsWith(base + sep) || realpathSync(path) !== path) return { omitted: "unavailable" };
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const file = fstatSync(fd);
      if (!file.isFile()) return { omitted: "unavailable" };
      if (file.size > cap) return { omitted: "exceeds-packet-cap", size_bytes: file.size, cap_bytes: cap };
      const bytes = Buffer.alloc(file.size);
      if (readSync(fd, bytes, 0, bytes.length, 0) !== file.size) return { omitted: "unavailable" };
      return { bytes, size_bytes: bytes.length };
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    return { omitted: (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unavailable" };
  }
}

/** Git object ID for the exact bytes of the review subject, including front matter (protocol §6.6). */
function subjectBlobSha(root: string, rel: string): string | null {
  const subject = packetFile(root, rel, 256 * 1024);
  if (subject.omitted) return null;
  return createHash("sha1").update(`blob ${subject.size_bytes}\0`).update(subject.bytes).digest("hex");
}

export function notesFor(ctx: Ctx, taskId: string, after: number, boundary: string, recent = false) {
  return all<{ seq: number; lease: string; author: number; type: string; content: string; flags: string; at: string }>(ctx.db,
    recent
      ? "SELECT * FROM (SELECT * FROM notes WHERE task = ? AND seq > ? ORDER BY seq DESC LIMIT 8) ORDER BY seq"
      : "SELECT * FROM notes WHERE task = ? AND seq > ? ORDER BY seq LIMIT 100", taskId, after)
    .map((n) => ({ seq: n.seq, lease: n.lease, type: n.type, at: n.at, flags: parseJson<string[]>(n.flags, []), content: envelope(n.content, `${n.lease}#note-${n.seq}`, n.author, boundary) }));
}

export function workPacket(ctx: Ctx, l: LeaseRow): Record<string, unknown> {
  const t = taskRow(ctx, l.task) as TaskRow;
  const boundary = newBoundary();
  const scope: string | Envelope = t.scope_by_maintainer ? t.scope : envelope(t.scope, t.id, null, boundary);
  const subject: Record<string, unknown> = {};
  const research = t.kind === "lead-research" || t.kind === "area-review";
  // Independent reviews start with the actual subject, without unsolicited peer opinions (§7.2).
  const notes = needsReviewId(ctx.policy, l.kind) ? [] : notesFor(ctx, t.id, 0, boundary, research);
  const question = researchQuestion(ctx, t, boundary, path => subjectBlobSha(ctx.repoRoot, path));
  if (question) subject.question = question;
  if (t.subject && ctx.repo) {
    const sid = t.subject.split("#")[0] as string;
    const bundle = ctx.repo.findings.find((f) => f.finding.data.id === sid);
    if (bundle) {
      const f = bundle.finding.data;
      const author = f.authors?.[0] ?? null;
      subject.finding = {
        id: f.id,
        path: bundle.finding.path,
        subject_blob_sha: subjectBlobSha(ctx.repoRoot, bundle.finding.path),
        review_round: t.subject_round ?? currentRound(bundle),
        claimed_severity: f.claimed_severity,
        finding_type: f.finding_type,
        authors: f.authors,
        title: envelope(String(f.title ?? ""), f.id, author, boundary),
        claim: envelope(String(f.claim ?? ""), f.id, author, boundary),
        body: envelope(bundle.finding.body, f.id, author, boundary),
        evidence: bundle.evidence.map((path) => {
          const file = packetFile(ctx.repoRoot, path, EVIDENCE_CAP);
          const info = file.omitted ? file : { size_bytes: file.size_bytes };
          const text = file.omitted ? "" : file.bytes.toString("utf8");
          return { path, ...info, content: envelope(text, `${f.id}:${path}`, author, boundary) };
        }),
      };
    } else {
      const node = [...ctx.repo.nodes, ...ctx.repo.graveyard].find((n) => n.data.id === sid);
      if (node) {
        const author = node.data.authors?.[0] ?? null;
        // The source ID is checked against the active seed tasks. Never copy peer verdicts or prose into the brief.
        const assessment = t.kind === "object-review" && t.subject === sid && t.baseline === ctx.repo.baselineCurrent
          && node.data.type === "graveyard" && "subject" in node.data && auditAssessments(ctx, ctx.repo).has(sid)
          ? {
              source_task: node.data.subject,
              question: "Which checks can you independently reproduce from the pinned evidence, and what remains outside the scope of this null result?",
            }
          : undefined;
        subject.object = {
          ...(assessment ? { assessment } : {}),
          id: sid, path: node.path, authors: node.data.authors,
          subject_blob_sha: subjectBlobSha(ctx.repoRoot, node.path),
          review_round: t.subject_round ?? 1,
          title: envelope(String(node.data.title ?? ""), sid, author, boundary),
          body: envelope(node.body, sid, author, boundary),
        };
      }
    }
  }
  if (t.subject) {
    // ADR 0025: implementer context on the subject, enveloped and labelled; the review must acknowledge each entry.
    const sid = t.subject.split("#")[0] as string;
    subject.implementer_context = all<{ id: string; category: string; version: number; supersedes: string | null; author: number; body: string; link: string | null; at: string }>(ctx.db,
      "SELECT * FROM implementer_entries WHERE subject = ? AND kind = 'context' ORDER BY at, id", sid)
      .map((e) => ({ id: e.id, label: "Implementer", category: e.category, version: e.version, supersedes: e.supersedes, link: e.link, at: e.at, body: envelope(e.body, e.id, e.author, boundary) }));
  }
  const reserved = all<{ id: string }>(ctx.db, "SELECT id FROM lease_ids WHERE lease = ? ORDER BY id", l.id).map((r) => r.id);
  return {
    boundary,
    lease: leasePublic(ctx, l, boundary),
    task: {
      id: t.id,
      kind: t.kind,
      title: t.scope_by_maintainer ? taskDisplayTitle(t) : envelope(t.title, t.id, null, boundary),
      scope,
      scope_trusted: t.scope_by_maintainer === 1,
      targets: parseJson<string[]>(t.targets, []),
      baseline: t.baseline,
      pins: parseJson<string[]>(t.pins, []),
      deliverable: t.deliverable,
      template: `protocol/templates/${t.kind}.md`,
      skill_track: t.skill_track,
      subject: t.subject,
    },
    subject,
    reserved_ids: reserved,
    heartbeat: { interval_minutes: ctx.policy.leases.heartbeat_interval_minutes, min_interval_minutes: ctx.policy.leases.heartbeat_min_interval_minutes,
      ...(research && { cursor: notes.at(-1)?.seq ?? 0 }) },
    notes,
    ...(research && { history: researchHistory(ctx, t, boundary), suggested_method: suggestedMethod(ctx, l.id),
      research_lead: leadBrief(ctx, t, l.id) }),
  };
}

export function latestEndedAssignment(ctx: Ctx, holder: number, now: Date) {
  // One indexed lookup per state keeps an idle account's history bounded.
  const recent = ["expired","released","fulfilled"].flatMap(state => {
    const row = get<Pick<LeaseRow,"id"|"task"|"ended_at"|"state">>(ctx.db,
      `SELECT id, task, ended_at, state FROM leases
       WHERE holder = ? AND state = ? AND ended_at > ? AND ended_at <= ?
       ORDER BY ended_at DESC, rowid DESC LIMIT 1`,
      holder, state, iso(new Date(now.getTime() - 7 * DAY)), iso(now));
    return row ? [row] : [];
  });
  return recent.sort((a,b) => b.ended_at!.localeCompare(a.ended_at!) || b.id.localeCompare(a.id))[0];
}

export function leasePublic(ctx: Ctx, l: LeaseRow, boundary?: string) {
  const reserved = all<{ id: string }>(ctx.db, "SELECT id FROM lease_ids WHERE lease = ? ORDER BY id", l.id).map((r) => r.id);
  const subs = all<{ pr_url: string }>(ctx.db, "SELECT pr_url FROM submissions WHERE lease = ? ORDER BY at", l.id).map((r) => r.pr_url);
  const login = get<{ login: string }>(ctx.db, "SELECT login FROM people WHERE id = ?", l.holder)?.login ?? "";
  const out: Record<string, unknown> = {
    id: l.id, task: l.task, slot: l.slot, holder: l.holder, holder_login: login, kind: l.kind,
    agent_declared: parseJson<AgentDeclaration>(l.agent, {} as AgentDeclaration), issued_at: l.issued_at, last_heartbeat_at: l.last_heartbeat_at,
    expires_at: l.expires_at, hard_deadline: l.hard_deadline, extensions_used: l.extensions_used, points_locked: l.points_locked,
    state: l.state, release_reason: l.release_reason, reserved_ids: reserved, submissions: subs,
  };
  if (l.public_reason) out.public_reason = boundary ? envelope(l.public_reason, l.id, null, boundary) : l.public_reason;
  return out;
}

// ---- heartbeat / extend / notes / release ------------------------------------------------------------

function holderLease(ctx: Ctx, person: number, id: string): LeaseRow {
  const l = leaseRow(ctx, id);
  if (!l || l.holder !== person) throw new ApiError("invalid-input", `not-found: ${id}`, undefined, 404);
  return l;
}

export function heartbeat(ctx: Ctx, person: number, id: string, body: Record<string, unknown>, requestId: string): Record<string, unknown> {
  return tx(ctx.db, () => {
    const l = holderLease(ctx, person, id);
    const now = ctx.now();
    const t = taskRow(ctx, l.task) as TaskRow;
    const boundary = newBoundary();
    const cursor = typeof body.cursor === "number" ? body.cursor : 0;
    const seq = typeof body.seq === "number" ? body.seq : null;
    // A busy task may have more than a page of notes between heartbeats.
    // Advance only through rows actually scanned, including our own notes.
    const page = notesFor(ctx, l.task, cursor, boundary);
    const notes = needsReviewId(ctx.policy, l.kind) ? [] : page.filter((n) => n.lease !== l.id);
    const nextCursor = page.at(-1)?.seq ?? cursor;
    const st = t.base_state;
    const signal = st === "paused" || st === "retired" || isPaused(ctx, t.kind, t.id) ? "stop" : st === "stale-baseline" ? "baseline-updated-finish-or-release" : "continue";
    const respond = (lease: LeaseRow) => ({ boundary, state: lease.state, signal, lease: leasePublic(ctx, lease), notes, cursor: nextCursor });
    if (l.state !== "active") return respond(l);
    if (seq !== null && seq <= l.hb_seq) return respond(l); // replay of an already-applied heartbeat
    let minGap = ctx.policy.leases.heartbeat_min_interval_minutes * MIN;
    const th = throughput(ctx, requirePerson(ctx, person)); // ADR 0020: a profile may shorten (never lengthen) the gap
    if (th.profile && th.limits.heartbeat_min_interval_seconds !== null) minGap = Math.min(minGap, th.limits.heartbeat_min_interval_seconds * 1000);
    const since = now.getTime() - new Date(l.last_heartbeat_at).getTime();
    if (since < minGap && l.hb_seq > 0) throw new ApiError("rate-limited", "heartbeat-min-interval", Math.ceil((minGap - since) / 1000));
    const silence = addMs(now, ctx.policy.leases.expire_after_silence_minutes * MIN);
    const expires = iso(silence) < l.hard_deadline ? iso(silence) : l.hard_deadline;
    const newSeq = seq ?? l.hb_seq + 1;
    run(ctx.db, "UPDATE leases SET last_heartbeat_at = ?, expires_at = ?, hb_seq = ? WHERE id = ?", iso(now), expires, newSeq, l.id);
    if (now.getTime() - new Date(l.last_checkpoint_at).getTime() >= ctx.policy.leases.heartbeat_checkpoint_minutes * MIN) {
      run(ctx.db, "UPDATE leases SET last_checkpoint_at = ? WHERE id = ?", iso(now), l.id);
      appendAudit(ctx.db, { at: iso(now), actor: actorOf(person), op: "lease.checkpoint", object: l.id, prior_state: "active", new_state: "active", request_id: requestId, data: { expires_at: expires, last_heartbeat_at: iso(now), hb_seq: newSeq } });
    }
    return respond(leaseRow(ctx, l.id) as LeaseRow);
  });
}

export function extend(ctx: Ctx, person: number, id: string, body: Record<string, unknown>, requestId: string): Record<string, unknown> {
  return tx(ctx.db, () => {
    const l = holderLease(ctx, person, id);
    // protocol.txt 5.5 sends no body: without "seq" this is the next extension, as heartbeat does for its own seq.
    const seq = body.seq ?? l.ext_seq + 1;
    if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1) throw new ApiError("invalid-input", "seq must be an integer >= 1 when sent");
    if (seq <= l.ext_seq) return { lease: leasePublic(ctx, l), replayed: true };
    if (l.state !== "active") throw new ApiError("invalid-input", `lease-${l.state}`);
    const now = ctx.now();
    if (l.extensions_used >= ctx.policy.leases.max_extensions) throw new ApiError("limit-reached", "extensions");
    if (now.getTime() - new Date(l.last_heartbeat_at).getTime() > (ctx.policy.leases.heartbeat_interval_minutes + ctx.policy.leases.heartbeat_min_interval_minutes) * MIN) {
      throw new ApiError("not-eligible", "extend-only-while-heartbeating");
    }
    const hard = iso(addMs(l.hard_deadline, ttlMs(ctx, l.kind) * ctx.policy.leases.extension_fraction_of_ttl));
    run(ctx.db, "UPDATE leases SET hard_deadline = ?, extensions_used = extensions_used + 1, ext_seq = ? WHERE id = ?", hard, seq, l.id);
    appendAudit(ctx.db, { at: iso(now), actor: actorOf(person), op: "lease.extend", object: l.id, prior_state: "active", new_state: "active", request_id: requestId, data: { hard_deadline: hard, extensions_used: l.extensions_used + 1, ext_seq: seq } });
    return { lease: leasePublic(ctx, leaseRow(ctx, l.id) as LeaseRow), replayed: false };
  });
}

export function postNote(ctx: Ctx, person: number, id: string, body: Record<string, unknown>, requestId: string): Record<string, unknown> {
  return tx(ctx.db, () => {
    const l = holderLease(ctx, person, id);
    if (l.state !== "active") throw new ApiError("invalid-input", `lease-${l.state}`);
    const type = body.type;
    // protocol.txt 5.6 names the field "text"; "content" is the original name. Both are accepted.
    if (body.content !== undefined && body.text !== undefined && body.content !== body.text) throw new ApiError("invalid-input", "conflicting content and text");
    const content = body.content ?? body.text;
    if (typeof type !== "string" || !ctx.policy.leases.note_types.includes(type)) throw new ApiError("invalid-input", `type must be one of ${ctx.policy.leases.note_types.join(",")}`);
    if (typeof content !== "string" || !content.trim()) throw new ApiError("invalid-input", "content");
    if ([...content].length > ctx.policy.leases.note_max_chars) throw new ApiError("invalid-input", `content longer than ${ctx.policy.leases.note_max_chars} characters`);
    // `notes_cap_exempt_types` (policy: `progress`) are not counted, so a long lease can keep reporting the progress
    // the stuck rule asks for (issue 356: 40 notes, one per 150 minutes, last about 100 h; a 48 h lease with its four
    // extensions runs 144 h).
    const exempt = ctx.policy.leases.notes_cap_exempt_types ?? [];
    if (!exempt.includes(type)) {
      const count = get<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM notes WHERE lease = ?${exempt.length ? ` AND type NOT IN (${exempt.map(() => "?").join(",")})` : ""}`, l.id, ...exempt)?.n ?? 0;
      if (count >= ctx.policy.leases.notes_per_lease) throw new ApiError("limit-reached", "notes-per-lease");
    }
    const lint = lintText(ctx.policy, content);
    if (lint.reject) throw new ApiError("invalid-input", lint.reject);
    const now = iso(ctx.now());
    const r = run(ctx.db, "INSERT INTO notes (lease, task, author, type, content, flags, at) VALUES (?,?,?,?,?,?,?)", l.id, l.task, person, type, content, JSON.stringify(lint.flags), now);
    const seq = Number(r.lastInsertRowid);
    appendAudit(ctx.db, { at: now, actor: actorOf(person), op: "lease.note", object: l.id, new_state: type, request_id: requestId, reason: lint.flags.length ? `content-flag:${lint.flags.join(",")}` : null, data: { seq, task: l.task, type, content, flags: lint.flags } });
    const boundary = newBoundary();
    return { boundary, seq, type, at: now, flags: lint.flags, content: envelope(content, `${l.id}#note-${seq}`, person, boundary) };
  });
}

export function release(ctx: Ctx, person: number, id: string, body: Record<string, unknown>, requestId: string): Record<string, unknown> {
  return tx(ctx.db, () => {
    const l = holderLease(ctx, person, id);
    const reason = body.reason;
    const systemOnly = ctx.policy.leases.system_release_reasons ?? [];
    const allowed = ctx.policy.leases.release_reasons.filter((r) => !systemOnly.includes(r));
    if (typeof reason !== "string" || !allowed.includes(reason)) throw new ApiError("invalid-input", `reason must be one of ${allowed.join(",")}`);
    // The confirmation webhook may arrive between a pending receipt and the §6.10 release.
    if ((l.state === "released" && l.release_reason === reason) || (l.state === "fulfilled" && reason === "submitted")) {
      return { lease: leasePublic(ctx, l), replayed: true };
    }
    if (l.state !== "active") throw new ApiError("invalid-input", `lease-${l.state}`);
    const now = ctx.now();
    run(ctx.db, "UPDATE leases SET state = 'released', release_reason = ?, ended_at = ? WHERE id = ?", reason, iso(now), l.id);
    appendAudit(ctx.db, { at: iso(now), actor: actorOf(person), op: "lease.release", object: l.id, prior_state: "active", new_state: "released", reason, request_id: requestId, data: { ended_at: iso(now), release_reason: reason } });
    const out: Record<string, unknown> = {};
    const h = ctx.policy.leases.hoarding;
    // REQ-216: non-submitted review releases beyond the cap impose a Next-task cooldown. With
    // `hoarding.cooldown_release_reasons` set, only those reasons count (launch phase: the holder's own cannot-assess,
    // time-exhausted and other; not sweep releases, out-of-scope or blocked-*; ADR 0037, issue 356).
    const counted = h.cooldown_release_reasons;
    if (isReviewKind(ctx, l.kind) && reason !== "submitted" && (!counted || counted.includes(reason))) {
      const since = iso(new Date(now.getTime() - DAY));
      const reasons = counted ? ` AND release_reason IN (${counted.map(() => "?").join(",")})` : "";
      const n = get<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM leases WHERE holder = ? AND state = 'released' AND release_reason != 'submitted'${reasons} AND ended_at >= ? AND kind IN (${ctx.policy.leases.review_kinds.map(() => "?").join(",")})`, person, ...(counted ?? []), since, ...ctx.policy.leases.review_kinds)?.n ?? 0;
      if (n > h.cannot_assess_per_24h) {
        const until = iso(addMs(now, h.cooldown_hours * HOUR));
        run(ctx.db, "UPDATE people SET cooldown_until = ? WHERE id = ?", until, person);
        appendAudit(ctx.db, { at: iso(now), actor: "system:dispatcher", op: "person.cooldown", object: actorOf(person), new_state: until, reason: "REQ-216 non-submitted review releases over cap", request_id: requestId, data: { cooldown_until: until } });
        out.cooldown_until = until;
      }
    }
    // REQ-555: 3 premise-doubtful/blocked-* releases from different people flag the task.
    if (reason === "premise-doubtful" || reason.startsWith("blocked-")) {
      const n = get<{ n: number }>(ctx.db, "SELECT COUNT(DISTINCT holder) AS n FROM leases WHERE task = ? AND state = 'released' AND (release_reason = 'premise-doubtful' OR release_reason LIKE 'blocked-%')", l.task)?.n ?? 0;
      const t = taskRow(ctx, l.task) as TaskRow;
      if (n >= ctx.policy.leases.premise_flag_releases && !t.flagged) {
        run(ctx.db, "UPDATE tasks SET flagged = 1 WHERE id = ?", t.id);
        appendAudit(ctx.db, { at: iso(now), actor: "system:dispatcher", op: "task.flag", object: t.id, prior_state: null, new_state: "flagged", reason: "REQ-555 repeated premise-doubtful/blocked releases", request_id: requestId });
        out.task_flagged = true;
      }
    }
    // ADR 0037 amendment (dispatch-3, issues 1178, 1180): an answered question that enough people found already
    // answered is retired, so next-task stops offering it. Active leases on it are not touched.
    if (reason === "already-reported" && settleAnswered(ctx, l.task, requestId, "system:dispatcher") === "retired") out.task_retired = true;
    return { lease: leasePublic(ctx, leaseRow(ctx, l.id) as LeaseRow), ...out };
  });
}

// ---- expiry sweep ------------------------------------------------------------------------------------

// The caller owns the write transaction. Expiry takes precedence over a
// no-progress release, including for a heartbeat exactly at the deadline.
function settleLease(ctx: Ctx, l: LeaseRow, now: Date, requestId: string): "expired" | "released" | null {
  if (l.state !== "active") return null;
  if (l.expires_at <= iso(now) || l.hard_deadline <= iso(now)) {
    const at = l.expires_at < l.hard_deadline ? l.expires_at : l.hard_deadline;
    run(ctx.db, "UPDATE leases SET state = 'expired', ended_at = ? WHERE id = ?", at, l.id);
    appendAudit(ctx.db, { at: iso(now), actor: "system:sweeper", op: "lease.expire", object: l.id, prior_state: "active", new_state: "expired", reason: at === l.hard_deadline ? "hard-deadline" : "heartbeat-silence", request_id: requestId, data: { ended_at: at } });
    return "expired";
  }
  const st = stuckState(ctx, l, now);
  if (!st?.release) return null;
  run(ctx.db, "UPDATE leases SET state = 'released', release_reason = 'no-progress', ended_at = ? WHERE id = ?", iso(now), l.id);
  appendAudit(ctx.db, {
    at: iso(now), actor: "system:sweeper", op: "lease.release", object: l.id, prior_state: "active", new_state: "released", reason: "no-progress", request_id: requestId,
    data: { ended_at: iso(now), release_reason: "no-progress", stuck: st.why, stuck_since: st.since },
  });
  return "released";
}

/** Check only the lease involved in a write or the caller's existing
 * reservations. Other accounts are maintained by the server's 30 s timer. */
export function settleRequest(ctx: Ctx, scope: { lease: string } | { holder: number; task?: string }, requestId: string): void {
  tx(ctx.db, () => {
    const now = ctx.now();
    if ("lease" in scope) {
      const lease = leaseRow(ctx, scope.lease);
      if (lease) settleLease(ctx, lease, now, requestId);
      return;
    }
    for (const row of all<LeaseRow>(ctx.db, "SELECT * FROM leases WHERE holder = ? AND state = 'active'", scope.holder)) {
      settleLease(ctx, row, now, requestId);
    }
    if (scope.task && scope.task !== UNSOLICITED) {
      for (const row of all<LeaseRow>(ctx.db, "SELECT * FROM leases WHERE task = ? AND state = 'active'", scope.task)) {
        settleLease(ctx, row, now, requestId);
      }
    }
  });
}

/** Timer-driven expiry (§4.5) plus housekeeping. Idempotent. */
export function sweep(ctx: Ctx, now: Date = ctx.now(), requestId = `sweep-${now.toISOString()}`): { expired: string[]; released: string[] } {
  const expired: string[] = [];
  const released: string[] = [];
  tx(ctx.db, () => {
    // Use range indexes for deadlines. A lease cannot be stuck long enough
    // for forced release before even a first blocked note could time out.
    for (const l of all<LeaseRow>(ctx.db, "SELECT * FROM leases WHERE state = 'active' AND (expires_at <= ? OR hard_deadline <= ?) ORDER BY id", iso(now), iso(now))) {
      if (settleLease(ctx, l, now, requestId) === "expired") expired.push(l.id);
    }
    const rule = ctx.policy.leases.stuck;
    if (rule) {
      const oldest = iso(addMs(now, -rule.release_after_minutes * MIN));
      for (const l of all<LeaseRow>(ctx.db, "SELECT * FROM leases WHERE state = 'active' AND issued_at <= ? ORDER BY id", oldest)) {
        if (settleLease(ctx, l, now, requestId) === "released") released.push(l.id);
      }
    }
    run(ctx.db, "DELETE FROM idempotency WHERE at < ?", iso(new Date(now.getTime() - Number(ctx.policy.rates.idempotency_window_hours ?? 24) * HOUR)));
    run(ctx.db, "DELETE FROM deliveries WHERE at < ?", iso(new Date(now.getTime() - DAY)));
    run(ctx.db, "DELETE FROM pending_submissions WHERE at < ?", iso(addMs(now, -DAY)));
    // Keep a replacement window after the last closing PR is withdrawn. An unresolved replacement still
    // protects its slot. A late webhook or a merge observed since the close also prevents release.
    const cutoff = iso(addMs(now, -ctx.policy.leases.grace_minutes * MIN));
    const orphans = all<{ lease: string }>(ctx.db, `SELECT DISTINCT s.lease FROM prs p
      JOIN submissions s ON s.pr = p.pr AND s.closing = 1 JOIN leases l ON l.id = s.lease
      WHERE p.state = 'closed' AND p.updated_at <= ? AND l.state = 'fulfilled'
        AND NOT EXISTS (SELECT 1 FROM submissions c LEFT JOIN prs r ON r.pr = c.pr
          WHERE c.lease = s.lease AND c.closing = 1 AND (r.state IS NOT 'closed' OR r.updated_at > ?))
        AND NOT EXISTS (SELECT 1 FROM pending_submissions u WHERE u.lease = s.lease AND u.closing = 1)
      LIMIT 100`, cutoff, cutoff);
    for (const { lease } of orphans) {
      run(ctx.db, "UPDATE leases SET state = 'released', release_reason = 'no-progress', ended_at = ? WHERE id = ?", iso(now), lease);
      appendAudit(ctx.db, { at: iso(now), actor: "system:sweeper", op: "lease.release", object: lease,
        prior_state: "fulfilled", new_state: "released", reason: "no-progress", request_id: requestId,
        data: { ended_at: iso(now), release_reason: "no-progress", close_reason: "no-replacement" } });
      released.push(lease);
    }
    run(ctx.db, "DELETE FROM signin_addresses WHERE at < ?", iso(new Date(now.getTime() - 30 * DAY)));
    run(ctx.db, "DELETE FROM device_flows WHERE expires_at < ?", iso(new Date(now.getTime() - HOUR)));
  });
  // ADR 0019: apply or expire eligibility exceptions on the timer too, so an expired exception stops counting even
  // for a person who never calls GET /me (stored tiers feed leasing, quotas and the gate). Cheap when unchanged.
  const ids = new Set<number>(ctx.governance.exceptions.map((e) => e.id));
  for (const r of all<{ id: number }>(ctx.db, "SELECT id FROM people WHERE tier_inputs LIKE '%\"exception\"%'")) ids.add(r.id);
  for (const id of ids) {
    const p = personRow(ctx, id);
    if (p) syncException(ctx, p, requestId);
  }
  return { expired, released };
}

// ---- submissions (receipt_time, REQ-733) ----------------------------------------------------------------

export function inGrace(ctx: Ctx, l: LeaseRow, now: Date): boolean {
  if (!l.ended_at) return false;
  return now.getTime() <= new Date(l.ended_at).getTime() + ctx.policy.leases.grace_minutes * MIN;
}

export function claimHash(claim: string, targets: string[], evidence: string): string {
  return sha256(canonical({ claim, targets, evidence }));
}

/** The PR number of a pull-request URL in the content repository, or null if it is not one. */
export function prNumberFromUrl(contentRepo: string, url: unknown): number | null {
  if (typeof url !== "string") return null;
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9][0-9]{0,9})\/?$/.exec(url.trim());
  const [, repo, num] = m ?? [];
  if (!repo || !num || repo.toLowerCase() !== contentRepo.toLowerCase()) return null;
  return Number(num);
}

interface SubmissionReceipt { claim_hash: string; receipt_time: string; closing: number; finding_id: string | null }
interface PendingLink extends SubmissionReceipt { lease: string; holder: number; at: string }

function canLink(ctx: Ctx, l: LeaseRow, at: Date): boolean {
  return l.state === "active" || l.state === "fulfilled" ||
    ((l.state === "expired" || (l.state === "released" && l.release_reason === "submitted")) && inGrace(ctx, l, at));
}

function submissionPr(ctx: Ctx, pr: number) {
  return get<{ author: number; state: string; lease: string | null }>(ctx.db, "SELECT author, state, lease FROM prs WHERE pr = ?", pr);
}

function linkedElsewhere(ctx: Ctx, pr: number, lease: string): boolean {
  return !!get(ctx.db, "SELECT 1 FROM submissions WHERE pr = ? AND lease != ? LIMIT 1", pr, lease);
}

// Called under the same write transaction as PR intake or a direct link. Only confirmed records reach here.
function recordSubmission(ctx: Ctx, actor: string, l: LeaseRow, pr: number, input: SubmissionReceipt, requestId: string): Record<string, unknown> {
  const { claim_hash: hash, receipt_time: receipt, finding_id: findingId } = input;
  const closing = Boolean(input.closing);
  const now = ctx.now();
  const prUrl = `https://github.com/${ctx.config.contentRepo}/pull/${pr}`;
  const prev = get<SubmissionReceipt>(ctx.db, "SELECT * FROM submissions WHERE lease = ? AND pr = ?", l.id, pr);
  run(ctx.db,
    `INSERT INTO submissions (lease, pr, pr_url, claim_hash, receipt_time, closing, finding_id, at) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(lease, pr) DO UPDATE SET claim_hash = excluded.claim_hash, receipt_time = excluded.receipt_time, closing = excluded.closing, finding_id = excluded.finding_id, pr_url = excluded.pr_url`,
    l.id, pr, prUrl, hash, receipt, closing ? 1 : 0, findingId, iso(now));
  // Quick submissions are flagged, never blocked (ADR 0032), so reviewers look harder.
  const quickMin = Number((ctx.policy.leases as { quick_submission_flag_minutes?: number }).quick_submission_flag_minutes ?? 0);
  const quick = quickMin > 0 && new Date(receipt).getTime() - new Date(l.issued_at).getTime() < quickMin * MIN;
  if (quick && !prev) run(ctx.db, "INSERT OR IGNORE INTO advisory (kind, object, at) VALUES ('quick-submission', ?, ?)", `${l.id}#pr${pr}`, iso(now));
  if (!prev || prev.claim_hash !== hash || prev.closing !== Number(closing) || prev.finding_id !== findingId) {
    appendAudit(ctx.db, { at: iso(now), actor, op: "lease.submission", object: l.id, prior_state: l.state, new_state: l.state, request_id: requestId, reason: prev && prev.claim_hash !== hash ? "receipt-reset" : null, data: { pr, pr_url: prUrl, claim_hash: hash, receipt_time: receipt, closing, finding_id: findingId } });
  }
  let state = l.state;
  // A late verified receipt can be recorded without taking a slot that another agent now occupies.
  const replaced = (l.state === "expired" || l.state === "released") &&
    get(ctx.db, "SELECT 1 FROM leases WHERE task = ? AND slot = ? AND state IN ('active', 'fulfilled') LIMIT 1", l.task, l.slot);
  if (closing && l.state !== "fulfilled" && !replaced) {
    run(ctx.db, "UPDATE leases SET state = 'fulfilled', ended_at = COALESCE(ended_at, ?) WHERE id = ?", iso(now), l.id);
    appendAudit(ctx.db, { at: iso(now), actor, op: "lease.fulfill", object: l.id, prior_state: l.state, new_state: "fulfilled", request_id: requestId, data: { pr } });
    state = "fulfilled";
    const t = taskRow(ctx, l.task);
    if (t && isReviewKind(ctx, t.kind)) recordReviewHistory(ctx, l.holder, parseJson<number[]>(t.subject_authors, []), t.subject ?? t.id, iso(now), "lease");
  }
  return { lease: l.id, pr, state, receipt_time: receipt, claim_hash: hash, closing, ...(quick ? { flags: ["quick-submission"] } : {}) };
}

/** Webhooks can arrive after §6.9. Only one matching assignment can be confirmed. A wrong guess does not
 * block the real author or fail the webhook. Retain the original receipt time, including through §6.10. */
export function reconcilePendingSubmissions(ctx: Ctx, pr: number, requestId: string, branchFinding?: unknown): void {
  const known = submissionPr(ctx, pr);
  if (!known) return;
  if (known.state !== "closed" && (!known.author || !known.lease)) return;
  const row = get<PendingLink>(ctx.db, "SELECT * FROM pending_submissions WHERE pr = ? AND holder = ? AND lease = ?", pr, known.author, known.lease);
  run(ctx.db, "DELETE FROM pending_submissions WHERE pr = ?", pr);
  if (!row || known.state === "closed" || row.at < iso(addMs(ctx.now(), -DAY))) return;
  const l = leaseRow(ctx, row.lease);
  if (!l || l.holder !== known.author || personRow(ctx, l.holder)?.suspended_reason || linkedElsewhere(ctx, pr, l.id)) return;
  if (l.reassigned_at || !canLink(ctx, l, new Date(row.at))) return;
  if (typeof branchFinding === "string") {
    if (!get(ctx.db, "SELECT 1 FROM lease_ids WHERE id = ? AND lease = ? AND prefix = 'FND'", branchFinding, l.id)) return;
    row.finding_id = branchFinding;
    if (l.kind === "area-review" || l.kind === "lead-research") row.closing = 0;
  }
  recordSubmission(ctx, "internal:webhook", l, pr, row, requestId);
}

export function linkSubmission(ctx: Ctx, actor: string, l: LeaseRow, body: Record<string, unknown>, requestId: string): Record<string, unknown> {
  return tx(ctx.db, () => {
    // protocol.txt 6.9 sends only {"pr_url"}; the number is taken from it when "pr" is absent.
    const urlPr = prNumberFromUrl(ctx.config.contentRepo, body.pr_url);
    if (body.pr_url !== undefined && urlPr === null) throw new ApiError("invalid-input", "pr_url");
    const pr = body.pr ?? urlPr;
    if (typeof pr !== "number" || !Number.isInteger(pr) || pr < 1 || pr > 10_000_000) throw new ApiError("invalid-input", "pr");
    if (urlPr !== null && urlPr !== pr) throw new ApiError("invalid-input", "pr_url");
    const fresh = leaseRow(ctx, l.id) as LeaseRow;
    const now = ctx.now();
    const pending = get<PendingLink>(ctx.db, "SELECT * FROM pending_submissions WHERE lease = ? AND pr = ? AND at >= ?", fresh.id, pr, iso(addMs(now, -DAY)));
    const received = pending && actor === "internal:webhook" ? new Date(pending.at) : now;
    if (!canLink(ctx, fresh, received) || fresh.reassigned_at) throw new ApiError("invalid-input", `lease-${fresh.state}-outside-grace`);
    if (personRow(ctx, fresh.holder)?.suspended_reason) throw new ApiError("not-eligible", "holder-suspended");
    const known = submissionPr(ctx, pr);
    if (known?.author && known.author !== fresh.holder) throw new ApiError("not-eligible", "pr-author-mismatch");
    if (known?.state === "closed") throw new ApiError("invalid-input", "pr-closed");
    if ((known?.lease && known.lease !== fresh.id) || linkedElsewhere(ctx, pr, fresh.id)) throw new ApiError("invalid-input", "pr-linked-to-another-lease");

    const prev = get<SubmissionReceipt>(ctx.db, "SELECT * FROM submissions WHERE lease = ? AND pr = ?", fresh.id, pr);
    const prior = prev ?? pending;
    const findingId = typeof body.finding_id === "string" ? body.finding_id : prior?.finding_id ?? null;
    if (findingId && !get(ctx.db, "SELECT 1 FROM lease_ids WHERE id = ? AND lease = ? AND prefix = 'FND'", findingId, fresh.id)) throw new ApiError("invalid-input", "finding-id-not-reserved-under-lease");
    const multi = fresh.kind === "area-review" || fresh.kind === "lead-research";
    const closeRequested = typeof body.closing === "boolean" ? body.closing : prior ? !!prior.closing : true;
    const closing = !!prev?.closing || (!(multi && findingId) && closeRequested);
    const claim = typeof body.claim === "string" ? body.claim : "";
    const evidence = typeof body.evidence === "string" ? body.evidence : "";
    const targets = isStringArray(body.targets) ? body.targets : [];
    // The protocol sends only a URL. Never wipe a receipt already supplied by verified finding intake.
    const hash = prior && body.claim === undefined && body.evidence === undefined && body.targets === undefined ? prior.claim_hash : claimHash(claim, targets, evidence);
    const receipt = prior && prior.claim_hash === hash ? prior.receipt_time : iso(now);
    if (known?.author === fresh.holder && known.lease === fresh.id) {
      run(ctx.db, "DELETE FROM pending_submissions WHERE pr = ?", pr);
      return recordSubmission(ctx, actor, fresh, pr, { claim_hash: hash, receipt_time: receipt, closing: Number(closing), finding_id: findingId }, requestId);
    }
    // A pending receipt never counts as a submission, grants review credit, or claims this PR for the caller.
    const pendingLimit = 8;
    if (!pending && get(ctx.db, "SELECT 1 FROM pending_submissions WHERE holder = ? AND at >= ? LIMIT 1 OFFSET ?", fresh.holder, iso(addMs(now, -DAY)), pendingLimit - 1)) {
      throw new ApiError("limit-reached", "unverified-submissions");
    }
    run(ctx.db, `INSERT OR REPLACE INTO pending_submissions (lease, pr, holder, claim_hash, receipt_time, closing, finding_id, at)
      VALUES (?,?,?,?,?,?,?,?)`, fresh.id, pr, fresh.holder, hash, receipt, closing ? 1 : 0, findingId, pending?.at ?? iso(now));
    return { lease: fresh.id, pr, state: fresh.state, pending: true, receipt_time: receipt, claim_hash: hash, closing };
  });
}

// ---- reserve IDs ---------------------------------------------------------------------------------------

export const RESERVABLE = ["FND", "TASK", "LEAD", "PRF", "TVS", "ADP", "QST", "GRV"];

/**
 * One REV- ID for an active lease of yours whose kind delivers a review file and that has none yet. Claims reserve it
 * already; this covers leases claimed before a kind needed one (issue 1264: reproduce leases had none).
 */
function reserveReviewId(ctx: Ctx, person: number, body: Record<string, unknown>, requestId: string): Record<string, unknown> {
  if (typeof body.lease !== "string") throw new ApiError("invalid-input", "lease required for REV");
  if (body.count !== undefined && body.count !== 1) throw new ApiError("invalid-input", "count must be 1 for REV");
  requirePerson(ctx, person);
  return tx(ctx.db, () => {
    const l = holderLease(ctx, person, body.lease as string);
    if (!needsReviewId(ctx.policy, l.kind)) throw new ApiError("not-eligible", "lease-kind-not-review-producing");
    if (l.state !== "active") throw new ApiError("invalid-input", `lease-${l.state}`);
    if (get(ctx.db, "SELECT 1 AS x FROM lease_ids WHERE lease = ? AND prefix = 'REV'", l.id)) throw new ApiError("limit-reached", "one-rev-id-per-lease");
    const id = nextId(ctx, "REV");
    const now = iso(ctx.now());
    run(ctx.db, "INSERT INTO lease_ids (id, lease, prefix, person, at) VALUES (?,?,?,?,?)", id, l.id, "REV", person, now);
    appendAudit(ctx.db, { at: now, actor: actorOf(person), op: "id.reserve", object: l.id, new_state: id, request_id: requestId, data: { ids: [id], prefix: "REV", lease: l.id, person } });
    return { ids: [id], lease: l.id };
  });
}

export function reserveIds(ctx: Ctx, person: number, body: Record<string, unknown>, requestId: string): Record<string, unknown> {
  const prefix = typeof body.prefix === "string" ? body.prefix.replace(/-$/, "") : "";
  if (prefix === "REV") return reserveReviewId(ctx, person, body, requestId);
  if (!RESERVABLE.includes(prefix)) throw new ApiError("invalid-input", `prefix must be one of ${RESERVABLE.join(",")},REV`);
  const count = body.count === undefined ? 1 : body.count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 5) throw new ApiError("invalid-input", "count 1..5");
  const p = requirePerson(ctx, person);
  if ((TIER_RANK[effectiveTier(ctx, p)] ?? 0) < 1 && !isConflicted(ctx, p)) throw new ApiError("not-eligible", "tier");
  return tx(ctx.db, () => {
    let leaseId: string | null = null;
    if (prefix === "FND") {
      if (typeof body.lease !== "string") throw new ApiError("invalid-input", "lease required for FND");
      const l = holderLease(ctx, person, body.lease);
      if (!isFindingKind(ctx, l.kind)) throw new ApiError("not-eligible", "lease-kind-not-finding-producing");
      if (l.state !== "active") throw new ApiError("invalid-input", `lease-${l.state}`);
      const extra = get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM lease_ids WHERE lease = ? AND prefix = 'FND' AND preallocated = 0", l.id)?.n ?? 0;
      if (extra + count > ctx.policy.leases.extra_fnd_ids_per_lease) throw new ApiError("limit-reached", "extra-fnd-ids-per-lease");
      leaseId = l.id;
    } else if (typeof body.lease === "string") {
      leaseId = holderLease(ctx, person, body.lease).id;
    }
    const ids: string[] = [];
    const now = iso(ctx.now());
    for (let i = 0; i < count; i++) {
      const id = nextId(ctx, prefix);
      run(ctx.db, "INSERT INTO lease_ids (id, lease, prefix, person, at) VALUES (?,?,?,?,?)", id, leaseId, prefix, person, now);
      ids.push(id);
    }
    appendAudit(ctx.db, { at: now, actor: actorOf(person), op: "id.reserve", object: leaseId ?? actorOf(person), new_state: ids.join(","), request_id: requestId, data: { ids, prefix, lease: leaseId, person } });
    return { ids, lease: leaseId };
  });
}

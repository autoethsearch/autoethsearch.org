// ApiSnapshot producer (REQ-604, REQ-612, REQ-1303), content-addressed export, REQ-614 rebuild, intake HTML (REQ-1211).
import { allDesignations, replayAutoReview } from "./autoreview.ts";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LEAD_AUTO_ID, deriveFollowUps, effectiveKeyring, githubRelease, orchestratorBudget, followUpViews, minisignVerifyKeyring, protocolDate, renderMarkdown, type ApiSnapshot, type GitHubRelease, type SnapshotFollowUp, type SnapshotIntake, type SnapshotLease, type SnapshotLedgerEntry } from "@sphincs/checker";
import { allAudit, auditTail, suppressed, verifyChain, type AuditEntry } from "./audit.ts";
import type { Ctx } from "./context.ts";
import { mode, pauses } from "./controls.ts";
import { all, get, run, tx } from "./db.ts";
import { leasePublic, type LeaseRow } from "./leases.ts";
import { publicPerson, type PersonRow } from "./people.ts";
import { ANSWERED_RETIRED, ANSWER_REVERTED, QUESTION_BASELINE_CHANGED, bumpCounter, closedEscalations, ESCALATION_SUFFIX, importRepo, synthesizeFollowUps, taskPublic, type TaskRow } from "./tasks.ts";
import { FOCUS_SUFFIX, QUESTION_OP, QUESTION_SUFFIX, restoreAskTask, restoreSecondLook, snapshotSection } from "./implementers.ts";
import { questionViews } from "./questions.ts";
import { canonical, iso, parseIdNumber, parseJson, sha256 } from "./util.ts";

const keyring = (ctx: Ctx) => effectiveKeyring(ctx.config.minisignKeys ?? [], ctx.config.minisignPubkey);
const verifies = (ctx: Ctx, bytes: Buffer, sig: string) => minisignVerifyKeyring(bytes, sig, keyring(ctx), protocolDate(bytes.toString("utf8")));

/** The `Version: X.Y.Z` header of a protocol text, or null. */
export function protocolTextVersion(text: string): string | null {
  return /^Version:\s*(\d+\.\d+\.\d+)\s*$/m.exec(text.split("\n").slice(0, 12).join("\n"))?.[1] ?? null;
}

/**
 * A protocol version's text, hash and release evidence. The signature is returned only when it verifies against
 * these exact bytes with the configured key (so a signature left over from an earlier text is never served as this
 * version's). A signature may sit beside the file or in the per-release copy `versions/protocol-v<v>.txt.minisig`.
 *
 * The version is the one the served text names in its header, never only the configured one: content sync (ADR 0031)
 * moves `protocol/protocol.txt` to a new release while `config.protocolVersion` keeps its boot value until the API
 * restarts, so labelling the current file with the configured version served one release's text and digest under the
 * other's name (issues 855, 908). A named version is served from its own copy in `protocol/versions/`, and from
 * `protocol/protocol.txt` only when that file's header names it. A text without a parsable header falls back to the
 * configured version.
 */
export function protocolInfo(ctx: Ctx, version: string): { version: string; text: string; sha256: string; minisign_signature: string | null; minisign_key_id: string | null; github_release?: GitHubRelease; url: string } | null {
  if (!/^[0-9A-Za-z.-]+$/.test(version)) return null;
  const latest = version === "latest";
  const candidates = latest ? ["protocol/protocol.txt"] : [`protocol/versions/protocol-v${version}.txt`, `protocol/versions/${version}/protocol.txt`, "protocol/protocol.txt"];
  for (const rel of candidates) {
    const abs = join(ctx.repoRoot, rel);
    if (!existsSync(abs)) continue;
    const bytes = readFileSync(abs);
    const text = bytes.toString("utf8");
    const named = protocolTextVersion(text);
    const isCurrentFile = rel === "protocol/protocol.txt";
    const v = latest ? (named ?? ctx.config.protocolVersion) : version;
    // Never serve another release's text under this version's name.
    if (named !== null && named !== v) continue;
    if (named === null && isCurrentFile && v !== ctx.config.protocolVersion) continue;
    const sigPaths = [...new Set([`${abs}.minisig`, join(ctx.repoRoot, "protocol", "versions", `protocol-v${v}.txt.minisig`)])];
    const checked = sigPaths.filter((f) => existsSync(f)).map((f) => readFileSync(f, "utf8")).map((s) => ({ s, r: verifies(ctx, bytes, s) })).find((x) => x.r.ok) ?? null;
    const release = checked ? null : githubRelease(ctx.repoRoot, v, bytes, isCurrentFile);
    const source = release ? `main/protocol/versions/protocol-v${v}.txt` : `protocol-v${v}/protocol/protocol.txt`;
    return {
      version: v, text, sha256: release?.sha256 ?? sha256(text), url: `https://github.com/${ctx.config.contentRepo}/blob/${source}`,
      minisign_signature: checked?.s ?? null, minisign_key_id: checked?.r.signedBy ?? null,
      ...(release && { github_release: release }),
    };
  }
  return null;
}

/** Highest released version whose `versions/protocol-v<v>.txt.minisig` verifies against its own file, or null. */
export function lastSignedProtocolVersion(ctx: Ctx): string | null {
  const dir = join(ctx.repoRoot, "protocol", "versions");
  if (!existsSync(dir)) return null;
  const signed = readdirSync(dir)
    .map((f) => /^protocol-v(\d+)\.(\d+)\.(\d+)\.txt\.minisig$/.exec(f))
    .filter((m): m is RegExpExecArray => !!m && existsSync(join(dir, m[0].slice(0, -".minisig".length))))
    .filter((m) => verifies(ctx, readFileSync(join(dir, m[0].slice(0, -".minisig".length))), readFileSync(join(dir, m[0]), "utf8")).ok)
    .map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as const)
    .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
  return signed[0] ? signed[0].join(".") : null;
}

export function statusObject(ctx: Ctx): ApiSnapshot["status"] {
  const now = iso(ctx.now());
  const m = mode(ctx);
  const reason = ctx.upstreamHead?.status(ctx).reason;
  const latest = get<{ data: string }>(ctx.db, "SELECT data FROM orchestrator_runs ORDER BY at DESC, rowid DESC LIMIT 1");
  const report = parseJson<ApiSnapshot["orchestrator_runs"][number] | undefined>(latest?.data, undefined);
  const proto = protocolInfo(ctx, "latest");
  const threshold = ctx.policy.dispatch.open_pr_pause_threshold;
  return {
    generated_at: now,
    components: [
      { name: "task-api", state: m === "normal" ? "ok" : m === "paused" ? "paused" : "degraded" },
      { name: "leasing", state: reason || m === "paused" ? "paused" : m === "degraded-no-leases" ? "degraded" : "ok",
        ...(reason ? { reason } : {}) },
    ],
    mode: m,
    pauses: pauses(ctx),
    protocol: {
      version: proto?.version ?? ctx.config.protocolVersion, sha256: proto?.sha256 ?? "", minisign_pubkey: ctx.config.minisignPubkey,
      url: proto?.url ?? "", minisign_signed: !!proto?.minisign_signature, minisign_key_id: proto?.minisign_key_id ?? null,
      last_signed_version: lastSignedProtocolVersion(ctx), ...(proto?.github_release && { github_release: proto.github_release }),
    },
    limits: { tiers: ctx.policy.tiers.tiers, rates: { ...ctx.policy.rates, signin_start_global_per_hour: ctx.policy.rates.device_start_sustained_per_hour ?? ctx.policy.rates.signin_start_global_per_hour }, leases: { ttl_hours: ctx.policy.leases.ttl_hours, max_extensions: ctx.policy.leases.max_extensions, grace_minutes: ctx.policy.leases.grace_minutes, hoarding: ctx.policy.leases.hoarding } },
    budget: { github_api: {}, ...orchestratorBudget(now, report), job_hours_today: 0, job_hours_cap: 40 },
    repo: { size_mb: null, commits_per_day: null,
      ...(typeof threshold === "number" && Number.isSafeInteger(threshold) && threshold > 0 ? {open_pr_pause_threshold:threshold} : {}),
      open_prs: all<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM prs WHERE state = 'open'")[0]?.n ?? 0 },
    incidents: [],
  };
}

export function snapshotLeases(ctx: Ctx, where = "state = 'active'"): SnapshotLease[] {
  return all<LeaseRow>(ctx.db, `SELECT * FROM leases WHERE ${where} ORDER BY id`).map((l) => {
    const pub = leasePublic(ctx, l) as unknown as SnapshotLease;
    pub.notes = all<{ type: string; at: string; content: string }>(ctx.db, "SELECT type, at, content FROM notes WHERE lease = ? ORDER BY seq", l.id);
    return pub;
  });
}

export function ledgerEntries(ctx: Ctx): SnapshotLedgerEntry[] {
  return all<SnapshotLedgerEntry & { agent: string | null }>(ctx.db, "SELECT * FROM ledger ORDER BY seq").map((e) => ({ ...e, agent: parseJson(e.agent as unknown as string, null) }));
}

export function intakeItems(ctx: Ctx): SnapshotIntake[] {
  return all<SnapshotIntake & { body: string; redaction: string | null }>(ctx.db, "SELECT * FROM intake WHERE state IN ('intake','intake-rejected','withdrawn','redacted') ORDER BY id")
    .map(({ body: _b, redaction: _r, ...rest }) => rest);
}

/** Derived follow-up leads from the last imported main (ADR 0016), text in untrusted envelopes with one boundary. */
export function followUpItems(ctx: Ctx, boundary?: string): SnapshotFollowUp[] {
  return ctx.repo ? followUpViews(deriveFollowUps(ctx.repo), boundary) : [];
}

// Keep only the association needed to locate a public review once the
// detailed lease leaves the seven-day snapshot. Never extend note retention.
function archivedReviewLinks(ctx:Ctx, cutoff:string) {
  type Link = NonNullable<ApiSnapshot["archived_review_links"]>[number];
  const candidates = new Map<string,{review:string; holder:number; finding:string; round:number; created:string} | null>();
  for (const bundle of ctx.repo?.findings ?? []) {
    if (bundle.decisions.some(d => d.data.kind === "redaction" || d.data.outcome === "redacted")) continue;
    const finding = bundle.finding.data.id;
    for (const {data:r} of bundle.reviews) {
      const holder = r.authors?.[0];
      if (!holder || r.subject !== finding || !/^LSE-\d+$/.test(r.lease)) continue;
      candidates.set(r.lease,candidates.has(r.lease) ? null :
        {review:r.id,holder,finding,round:r.review_round,created:r.created});
    }
  }
  if (!candidates.size) return [];
  type Row = Omit<Link,"review"> & {subject:string; round:number};
  const rows = all<Row>(ctx.db,`SELECT l.id AS lease,l.task,l.holder,l.issued_at,t.subject,t.subject_round AS round
    FROM leases l JOIN tasks t ON t.id=l.task
    WHERE l.id IN (SELECT value FROM json_each(?)) AND l.state='fulfilled' AND l.ended_at < ?
      AND l.kind='finding-review' AND t.kind='finding-review' AND t.synthetic=1 AND t.flagged=0
      AND NOT EXISTS (SELECT 1 FROM intake i WHERE i.id IN (t.subject,replace(t.subject,?,''))
        AND (i.state='redacted' OR i.redaction IS NOT NULL))
    ORDER BY l.id`,JSON.stringify([...candidates.keys()]),cutoff,ESCALATION_SUFFIX);
  const links:Link[] = [];
  for (const {lease,task,holder,issued_at,subject,round} of rows) {
    const r = candidates.get(lease);
    if (!r || r.holder !== holder || r.round !== round ||
        (subject !== r.finding && subject !== r.finding + ESCALATION_SUFFIX) ||
        !(Date.parse(r.created) >= Date.parse(issued_at.slice(0,10)))) continue;
    links.push({review:r.review,lease,task,holder,issued_at});
  }
  return links;
}

export function buildSnapshot(ctx: Ctx, auditTailSize = 500): ApiSnapshot {
  const now = iso(ctx.now());
  const cutoff = iso(new Date(Date.parse(now) - 7 * 86_400_000));
  const archived = archivedReviewLinks(ctx,cutoff);
  const progress = new Map<string,{required:number;merged:number}>();
  const closed = closedEscalations(ctx,progress);
  // Only link a single unambiguous intake item per PR. A submission URL alone is no proof of merge.
  const merged = all<Pick<SnapshotIntake, "id" | "pr" | "pr_url" | "author">>(ctx.db, `
    SELECT i.id, i.pr, i.pr_url, i.author FROM intake i
    JOIN prs p ON p.pr = i.pr AND p.author = i.author
    WHERE i.state = 'merged' AND i.redaction IS NULL AND p.state = 'merged'
      AND i.pr NOT IN (SELECT pr FROM intake GROUP BY pr HAVING COUNT(*) > 1)
    ORDER BY i.id`).filter(r => /^FND-\d+$/.test(r.id) && Number.isSafeInteger(r.author) && r.author > 0 &&
      Number.isSafeInteger(r.pr) && r.pr > 0 && r.pr_url === `https://github.com/${ctx.config.contentRepo}/pull/${r.pr}`);
  return {
    schema: "sphincs-api-snapshot/1",
    generated_at: now,
    status: statusObject(ctx),
    tasks: all<TaskRow>(ctx.db, "SELECT * FROM tasks ORDER BY id").map((t) => {
      const p = taskPublic(ctx, t);
      // Keep the review subject with the lease snapshot, independent of the optional task catalogue.
      const review = p.finding_review ? { finding_review: p.finding_review } : {};
      const escalation = p.finding_review?.escalation && progress.get(p.id);
      const followUp = p.synthetic && p.kind === "lead-research" && p.subject && LEAD_AUTO_ID.test(p.subject) && /^R\d+$/.test(p.baseline)
        ? { follow_up: { subject: p.subject, baseline: p.baseline, targets: p.targets } } : {};
      return { ...review, ...followUp, ...(escalation ? {escalation_progress:escalation} : {}), id: p.id, state: p.state as ApiSnapshot["tasks"][number]["state"], slots: p.slots, active: p.active, fulfilled: p.fulfilled, holders: p.holders, flagged: p.flagged };
    }),
    leases: snapshotLeases(ctx, "state = 'active' OR ended_at >= '" + cutoff + "'"),
    ...(archived.length ? {archived_review_links:archived} : {}),
    audit: auditTail(ctx.db, auditTailSize),
    ledger: ledgerEntries(ctx),
    people: all<PersonRow>(ctx.db, "SELECT * FROM people ORDER BY id").map((p) => publicPerson(ctx, p)),
    intake: intakeItems(ctx),
    ...(merged.length ? { merged_findings: merged } : {}),
    orchestrator_runs: all<{ data: string }>(ctx.db, "SELECT data FROM orchestrator_runs ORDER BY at").map((r) => JSON.parse(r.data) as ApiSnapshot["orchestrator_runs"][number]),
    follow_ups: followUpItems(ctx),
    escalations_closed: closed,
    implementer: snapshotSection(ctx) as unknown as ApiSnapshot["implementer"],
    designations: allDesignations(ctx) as unknown as ApiSnapshot["designations"],
    questions: questionViews(ctx),
  };
}

export interface ManifestFile {
  kind: string;
  path: string;
  sha256: string;
  bytes: number;
  first_seq?: number;
  last_seq?: number;
}

/** Write data/api-manifest.json + content-addressed segments (REQ-612, REQ-1303). */
export function exportData(ctx: Ctx, dir: string, segmentSize = 1000): { manifest: string; files: ManifestFile[] } {
  mkdirSync(join(dir, "api"), { recursive: true });
  const files: ManifestFile[] = [];
  const put = (kind: string, value: unknown, extra: Partial<ManifestFile> = {}) => {
    const text = `${JSON.stringify(value)}\n`;
    const h = sha256(text);
    const path = `api/${kind}-${h}.json`;
    if (!existsSync(join(dir, path))) writeFileSync(join(dir, path), text);
    files.push({ kind, path, sha256: h, bytes: Buffer.byteLength(text), ...extra });
  };
  const audit = allAudit(ctx.db);
  for (let i = 0; i < audit.length; i += segmentSize) {
    const seg = audit.slice(i, i + segmentSize);
    put("audit", seg, { first_seq: seg[0]?.seq, last_seq: seg[seg.length - 1]?.seq });
  }
  const snap = buildSnapshot(ctx, 0);
  put("ledger", snap.ledger);
  put("leases", snapshotLeases(ctx, "1 = 1"));
  put("tasks", snap.tasks);
  put("people", snap.people);
  put("intake", snap.intake);
  put("follow-ups", snap.follow_ups ?? []);
  put("questions", snap.questions ?? []);
  put("status", snap.status);
  const chain = verifyChain(audit);
  const manifest = { schema: "sphincs-api-manifest/1", generated_at: iso(ctx.now()), audit_head: chain.head, audit_entries: audit.length, chain_ok: chain.ok, files };
  writeFileSync(join(dir, "api-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { manifest: join(dir, "api-manifest.json"), files };
}

/**
 * REQ-614: rebuild a fresh DB from the repo (task definitions) plus the audit export.
 * Restores leases (incl. checkpointed expires_at), reserved IDs, submissions, notes, ledger, people tiers/profiles.
 */
export function rebuildFromAudit(ctx: Ctx, entries: AuditEntry[]): { ok: boolean; replayed: number } {
  const chain = verifyChain(entries);
  if (!chain.ok) throw new Error(`audit chain broken at seq ${chain.bad_seq}`);
  const db = ctx.db;
  // Reserve historical generated IDs before allocating any new ones. The current repository can
  // have a different task order, and older deployments issued both kinds from the same counter.
  const taskIds = new Map<string, string>();
  const moved = new Map<string, string>();
  for (const e of entries) {
    if (e.op !== "task.synthesize" && e.op !== "task.reid") continue;
    const d = e.data as Record<string, unknown> | null;
    if (!d || typeof d.subject !== "string" || typeof d.kind !== "string") continue;
    const id = e.op === "task.reid" ? String(d.to) : e.object;
    if (!/^TASK-\d+$/.test(id)) continue;
    if (id !== e.object) moved.set(e.object, id);
    taskIds.set(JSON.stringify([d.kind, d.subject, d.round ?? 1]), id);
    bumpCounter(ctx, "TASK", parseIdNumber(id) ?? 0);
  }
  ctx.replayTaskIds = taskIds;
  suppressed.add(db);
  try {
    // No settlement here: the replay below restores every ledger entry with its original seq, and settling first
    // would post entries of its own under those seqs. The next import settles and finds nothing to add.
    importRepo(ctx, "rebuild", "system:rebuild", undefined, { settle: false });
  } finally {
    delete ctx.replayTaskIds;
    suppressed.delete(db);
  }
  let replayed = 0;
  tx(db, () => {
    for (const e of entries) {
      run(db, "INSERT INTO audit (seq, at, actor, op, object, prior_state, new_state, reason, request_id, data, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        e.seq, e.at, e.actor, e.op, e.object, e.prior_state, e.new_state, e.reason, e.request_id, e.data ? JSON.stringify(e.data) : null, e.prev_hash, e.hash);
      const d = (e.data ?? {}) as Record<string, unknown>;
      const s = (k: string): string | null => (d[k] === undefined || d[k] === null ? null : String(d[k]));
      switch (e.op) {
        case "task.synthesize":
          if (String(d.subject ?? "").endsWith("#second-look")) {
            suppressed.add(db); // the entry itself is being replayed; do not log it again
            try {
              restoreSecondLook(ctx, moved.get(e.object) ?? e.object, d);
            } finally {
              suppressed.delete(db);
            }
          }
          if (String(d.subject ?? "").endsWith(FOCUS_SUFFIX) || String(d.subject ?? "").endsWith(QUESTION_SUFFIX)) {
            suppressed.add(db);
            try {
              restoreAskTask(ctx, moved.get(e.object) ?? e.object, d);
            } finally {
              suppressed.delete(db);
            }
          }
          if (d.available_at) run(db, "UPDATE tasks SET available_at = ? WHERE id = ?", s("available_at"), moved.get(e.object) ?? e.object);
          break;
        case "task.reid": {
          // Leases recorded before the ID change still refer to the prior ID.
          const leases = ((d.leases as string[]) ?? []).filter((x) => typeof x === "string");
          if (s("to") && leases.length > 0) {
            const marks = leases.map(() => "?").join(",");
            run(db, `UPDATE leases SET task = ? WHERE id IN (${marks})`, s("to"), ...leases);
            run(db, `UPDATE notes SET task = ? WHERE lease IN (${marks})`, s("to"), ...leases);
          }
          break;
        }
        case "lease.issue":
          run(db, `INSERT INTO leases (id, task, slot, holder, kind, agent, issued_at, last_heartbeat_at, expires_at, hard_deadline, points_locked, state, last_checkpoint_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?, 'active', ?)`, e.object, s("task"), Number(d.slot), Number(d.holder), s("kind"), JSON.stringify(d.agent ?? {}),
            s("issued_at"), s("issued_at"), s("expires_at"), s("hard_deadline"), d.points_locked === null ? null : Number(d.points_locked), s("issued_at"));
          for (const rid of (d.reserved_ids as string[]) ?? []) run(db, "INSERT INTO lease_ids (id, lease, prefix, person, at, preallocated) VALUES (?,?,?,?,?,1)", rid, e.object, rid.split("-")[0] as string, Number(d.holder), e.at);
          break;
        case "lease.checkpoint":
          run(db, "UPDATE leases SET expires_at = ?, last_heartbeat_at = ?, hb_seq = ?, last_checkpoint_at = ? WHERE id = ?", s("expires_at"), s("last_heartbeat_at"), Number(d.hb_seq ?? 0), e.at, e.object);
          break;
        case "lease.extend":
          run(db, "UPDATE leases SET hard_deadline = ?, extensions_used = ?, ext_seq = ? WHERE id = ?", s("hard_deadline"), Number(d.extensions_used), Number(d.ext_seq ?? 0), e.object);
          break;
        case "lease.release":
          run(db, "UPDATE leases SET state = 'released', release_reason = ?, ended_at = ? WHERE id = ?", s("release_reason"), s("ended_at"), e.object);
          break;
        case "lease.expire":
          run(db, "UPDATE leases SET state = 'expired', ended_at = ? WHERE id = ?", s("ended_at"), e.object);
          break;
        case "lease.fulfill":
          run(db, "UPDATE leases SET state = 'fulfilled', ended_at = COALESCE(ended_at, ?) WHERE id = ?", e.at, e.object);
          break;
        case "lease.revoke":
          run(db, "UPDATE leases SET state = 'revoked', ended_at = ?, public_reason = ? WHERE id = ?", s("ended_at"), e.reason, e.object);
          break;
        case "lease.reassign":
          run(db, "UPDATE leases SET reassigned_at = ? WHERE id = ?", e.at, e.object);
          break;
        case "lease.submission":
          run(db, `INSERT INTO submissions (lease, pr, pr_url, claim_hash, receipt_time, closing, finding_id, at) VALUES (?,?,?,?,?,?,?,?)
            ON CONFLICT(lease, pr) DO UPDATE SET claim_hash = excluded.claim_hash, receipt_time = excluded.receipt_time, closing = excluded.closing`,
            e.object, Number(d.pr), s("pr_url"), s("claim_hash"), s("receipt_time"), d.closing ? 1 : 0, s("finding_id"), e.at);
          break;
        case "lease.note":
          run(db, "INSERT INTO notes (seq, lease, task, author, type, content, flags, at) VALUES (?,?,?,?,?,?,?,?)", Number(d.seq), e.object, s("task"), Number(e.actor.slice(1)), s("type"), s("content"), JSON.stringify(d.flags ?? []), e.at);
          break;
        case "id.reserve":
          for (const rid of (d.ids as string[]) ?? []) run(db, "INSERT INTO lease_ids (id, lease, prefix, person, at) VALUES (?,?,?,?,?)", rid, s("lease"), s("prefix"), Number(d.person), e.at);
          break;
        case "ledger.post":
          run(db, "INSERT INTO ledger (seq, person, centipoints, event, subject, policy_version, at, agent, reverses) VALUES (?,?,?,?,?,?,?,?,?)",
            Number(d.seq), Number(d.person), Number(d.centipoints), s("event"), s("subject"), s("policy_version"), s("at"), d.agent ? JSON.stringify(d.agent) : null, d.reverses === null || d.reverses === undefined ? null : Number(d.reverses));
          break;
        case "person.tier": {
          const id = Number(e.object.slice(1));
          run(db, "INSERT INTO people (id, login, created_at, tier, tier_inputs, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET tier = excluded.tier, tier_inputs = excluded.tier_inputs",
            id, s("login") ?? "", "", e.new_state ?? "T0", JSON.stringify(d.inputs ?? {}), e.at);
          if (d.login) run(db, "UPDATE people SET login = ? WHERE id = ?", s("login"), id);
          break;
        }
        case "implementer.accept":
          run(db, "INSERT OR REPLACE INTO implementer_accepted (person, scope, at) VALUES (?,?,?)", Number(e.object.slice(1)), JSON.stringify(d.scope ?? []), e.at);
          break;
        case "implementer.context":
        case "implementer.addressed":
        case "implementer.second-look":
        case "implementer.focus":
        case "implementer.answer":
        case "implementer.verified-fixed":
        case QUESTION_OP: // questions to the swarm (ADR 0039) share the table; their IDs are ASK-
          run(db, "INSERT OR IGNORE INTO implementer_entries (id, kind, subject, author, version, supersedes, category, body, link, round_task, why, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            e.object, s("kind"), s("subject"), Number(d.author), Number(d.version ?? 1), s("supersedes"), s("category"), s("body") ?? "", s("link"), s("round_task"), s("why"), e.at);
          bumpCounter(ctx, e.object.split("-")[0] as string, parseIdNumber(e.object) ?? 0);
          break;
                case "person.profile":
          // Older entries also carried employers/funders/author ties; those are ignored (ADR 0019).
          run(db, "UPDATE people SET capability = ? WHERE id = ?", JSON.stringify(d.capability ?? {}), Number(e.object.slice(1)));
          break;
        case "person.cooldown":
          run(db, "UPDATE people SET cooldown_until = ? WHERE id = ?", s("cooldown_until"), Number(e.object.slice(1)));
          break;
        case "task.flag":
          run(db, "UPDATE tasks SET flagged = 1 WHERE id = ?", e.object);
          break;
        case "task.state":
          // Older question synthesis events omit the original baseline. The first
          // import archiving the question records it even for those legacy tasks.
          if (e.reason === QUESTION_BASELINE_CHANGED && typeof d.baseline === "string") {
            run(db, "UPDATE tasks SET baseline = ?, base_state = 'stale-baseline' WHERE id = ? AND synthetic = 1 AND kind = 'lead-research'",
              d.baseline, moved.get(e.object) ?? e.object);
            break;
          }
          // Only the moves that depend on lease history the rebuild's import cannot see (ADR 0037 amendment,
          // dispatch-3): an answered question retired, or reopened when its answer left main.
          if (e.reason !== ANSWERED_RETIRED && e.reason !== ANSWER_REVERTED) continue;
          // A historical answer reversal cannot reopen a task archived by the current import.
          run(db, "UPDATE tasks SET base_state = ? WHERE id = ? AND base_state IN ('open', 'done')", e.new_state, e.object);
          break;
        default:
          if (replayAutoReview(ctx, e)) break; // ADR 0035: designations, confirmations, clears
          continue;
      }
      replayed++;
    }
    // Only now are historical leases available for deciding whether a question
    // was answered. Fill any new revision that was not in the original audit.
    if (ctx.repo) {
      suppressed.add(db);
      try {
        synthesizeFollowUps(ctx, ctx.repo, "rebuild", "system:rebuild");
      } finally {
        suppressed.delete(db);
      }
    }
    // Counters: never re-issue an ID that appears anywhere in the replayed state.
    const ids = [
      ...all<{ id: string }>(db, "SELECT id FROM leases"), ...all<{ id: string }>(db, "SELECT id FROM lease_ids"), ...all<{ id: string }>(db, "SELECT id FROM tasks"),
    ];
    for (const { id } of ids) {
      const n = parseIdNumber(id);
      if (n === null) continue;
      bumpCounter(ctx, id.split("-")[0] as string, n); // a generated task's ID moves the generated counter, not TASK
    }
  });
  return { ok: true, replayed };
}

// ---- intake HTML fallback (REQ-1211, REQ-579) ----------------------------------------------------------

export const INTAKE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** Link-preview tags matching the static site's layout (site/src/layouts/Base.astro): canonical, Open Graph, Twitter, icons. */
export function shareMeta(siteOrigin: string, title: string, description: string, path: string): string {
  const origin = siteOrigin.replace(/\/+$/, "");
  const url = esc(`${origin}${path}`), image = esc(`${origin}/og.png`), t = esc(title), d = esc(description);
  const alt = "sphincs.review: Open security review of SPHINCS";
  return [
    `<link rel="canonical" href="${url}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="sphincs.review">`,
    `<meta property="og:title" content="${t}">`,
    `<meta property="og:description" content="${d}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${image}">`,
    `<meta property="og:image:type" content="image/png">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${alt}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${t}">`,
    `<meta name="twitter:description" content="${d}">`,
    `<meta name="twitter:image" content="${image}">`,
    `<meta name="twitter:image:alt" content="${alt}">`,
    `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`,
    `<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">`,
    `<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">`,
  ].join("\n");
}

export function renderIntake(ctx: Ctx, id: string): { status: number; html: string } {
  const row = /^FND-\d{6,}$/.test(id)
    ? all<{ id: string; pr: number; pr_url: string; title: string; claim: string; body: string; finding_type: string; claimed_severity: string; author: number; author_login: string; received_at: string; state: string; redaction: string | null }>(ctx.db, "SELECT * FROM intake WHERE id = ?", id)[0]
    : undefined;
  const description = !row || row.state === "merged" ? "No current intake record for this finding."
    : row.state === "redacted" ? "Redacted at intake. The public claim has been removed."
    : row.state === "withdrawn" ? "Withdrawn before merge. The pull request closed before the claim entered review."
    : row.state === "intake-rejected" ? "Rejected at intake. A failed submission check gives no verdict on the claim."
    : "Awaiting review. The submission passed intake checks. The claim remains unverified.";
  const page = (title: string, main: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="robots" content="noindex, nofollow"><title>${esc(title)} · sphincs.review</title>
${shareMeta(ctx.config.siteOrigin, `${title} · sphincs.review`, description, `/findings/${encodeURIComponent(id)}/`)}</head>
<body><header><a href="/">sphincs.review</a> · <a href="/findings/">Findings</a></header><main>${main}</main>
<footer><p>Contributor content is untrusted data. Licensed MIT.</p></footer></body></html>`;
  if (!row || row.state === "merged") return { status: 404, html: page("Not found", `<h1>Not found</h1><p>No intake item ${esc(id)}. Merged findings are on the static site.</p>`) };
  if (row.state === "redacted") {
    const r = parseJson<{ category: string; content_sha256: string; reason: string }>(row.redaction, { category: "", content_sha256: "", reason: "" });
    return { status: 200, html: page(`${row.id} (redacted)`, `<h1>${esc(row.id)}: redacted</h1><p>Category: ${esc(r.category)}</p><p>Content SHA-256: <code>${esc(r.content_sha256)}</code></p><p>Reason: ${esc(r.reason)}</p>`) };
  }
  const safePrUrl = Number.isSafeInteger(row.pr) && row.pr > 0 &&
    row.pr_url === `https://github.com/${ctx.config.contentRepo}/pull/${row.pr}`;
  const prCell = safePrUrl
    ? `<a href="${esc(row.pr_url)}" rel="ugc nofollow noopener">Pull request #${row.pr}</a>`
    : "Link unavailable";
  const main = `<article>
<p><strong>State:</strong> ${esc(row.state)}</p>
<p>${description}</p>
<h1>[UNVERIFIED CLAIM] ${esc(row.id)}: ${esc(row.title)}</h1>
<dl><dt>Type</dt><dd>${esc(row.finding_type)}</dd><dt>Claimed severity</dt><dd>[UNVERIFIED CLAIM] claimed ${esc(row.claimed_severity)}</dd>
<dt>Author</dt><dd><a href="/people/u${row.author}/">${esc(row.author_login || `u${row.author}`)}</a></dd><dt>Received</dt><dd>${esc(row.received_at)}</dd>
<dt>Pull request</dt><dd>${prCell}</dd></dl>
<section><h2>Claim</h2>${renderMarkdown(row.claim)}</section>
<section><h2>Body</h2>${renderMarkdown(row.body)}</section></article>`;
  return { status: 200, html: page(`[UNVERIFIED CLAIM] ${row.id}`, main) };
}

export const canonicalJson = canonical;

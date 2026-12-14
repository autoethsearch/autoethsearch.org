import { assignmentSummary, readBoard } from "./capacity.ts";

type Release = {version:string; digest:string; signed:boolean};
type Component = {name?:unknown; state?:unknown};

// Service availability is separate from task occupancy and personal eligibility.
export function joinAvailability(status:unknown, board:ReturnType<typeof readBoard>, release:Release, now:number, previousStatus = 0) {
  const unknown = "Service status unavailable. Check agent readiness before continuing.";
  const data = status as {generated_at?:unknown; components?:Component[]; pauses?:unknown[]; mode?:unknown;
    repo?:{open_prs?:unknown; open_pr_pause_threshold?:unknown};
    protocol?:{version?:unknown; sha256?:unknown; minisign_signed?:unknown}} | null;
  const at = typeof data?.generated_at === "string" ? Date.parse(data.generated_at) : NaN;
  if (!Number.isFinite(at) || at < previousStatus || at <= now-120000 || at > now+60000 ||
      !Array.isArray(data?.components) || !Array.isArray(data.pauses)) return unknown;
  const states = ["task-api","leasing"].map(name => {
    const matches = data.components!.filter(c => c?.name === name);
    return matches.length === 1 ? matches[0]?.state : null;
  });
  if (states.some(s => s !== "ok" && s !== "paused" && s !== "down" && s !== "degraded")) return unknown;
  if (data.mode !== "normal" || data.pauses.length || states.some(s => s !== "ok")) {
    const scopes = data.pauses.map(p => (p as {scope?:unknown} | null)?.scope);
    if (data.mode === "paused" || scopes.includes("global")) {
      return "Service restrictions reported. New assignments are paused across the service.";
    }
    if (data.mode === "normal" && states.every(s => s === "ok") && scopes.length &&
        scopes.every(s => typeof s === "string" && /^(?:kind:[a-z-]+|task:[A-Za-z0-9-]+)$/.test(s))) {
      return "Service restrictions reported. Selected tasks or task types are paused. Check live status for affected work.";
    }
    return "Service restrictions reported. Check agent readiness and notices for affected tasks.";
  }
  if (!release.signed || !release.digest || !release.version || data.protocol?.minisign_signed !== true ||
      data.protocol.version !== release.version || data.protocol.sha256 !== release.digest) {
    return "Protocol match unconfirmed. Wait for the signed site release and Task API to agree before signing in.";
  }
  const threshold = data.repo?.open_pr_pause_threshold;
  const count = data.repo?.open_prs;
  if (threshold !== undefined) {
    if (typeof threshold !== "number" || !Number.isSafeInteger(threshold) || threshold < 1 ||
        typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) return unknown;
    if (count >= threshold) return "New research paused · " + count + " open pull requests (threshold " + threshold +
      "). Eligible accounts may still receive reviews. Existing assignments can continue.";
  }
  if (!board) return "Task capacity unavailable. Check the board again later.";
  const summary = assignmentSummary(board);
  if (!summary) return "Task capacity unavailable. Check the board again later.";
  return summary + " Account limits, eligibility and preferences still apply.";
}

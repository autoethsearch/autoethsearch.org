import { envelope, type CommonFrontMatter, type RepoContent } from "@sphincs/checker";
import type { Ctx } from "./context.ts";
import { all } from "./db.ts";
import type { TaskRow } from "./tasks.ts";
import { parseJson } from "./util.ts";

interface Attempt {
  id: string;
  path: string;
  baseline: string;
  date: string;
  author: number | null;
  summary: string;
  tried?: string;
  limit?: string;
}

// Index once per imported checkout. Match the precise task and baseline, never just a shared target.
function byTask(repo: RepoContent) {
  const index = new Map<string, Attempt[]>();
  function add(task: unknown, path: string, d: CommonFrontMatter | Record<string, unknown>, tried?: string, limit?: string) {
    if (typeof task !== "string" || !task.startsWith("TASK-")) return;
    if (typeof d.id !== "string" || typeof d.baseline !== "string" || typeof d.summary !== "string") return;
    const attempts = index.get(task) ?? [];
    attempts.push({ id: d.id, path, baseline: d.baseline, date: String(d.updated ?? d.created),
      author: Array.isArray(d.authors) && typeof d.authors[0] === "number" ? d.authors[0] : null,
      summary: d.summary, tried, limit });
    index.set(task, attempts);
  }
  for (const { finding, withdrawal, decisions } of repo.findings) {
    if (withdrawal || decisions.some(d => d.data.kind === "redaction" || d.data.outcome === "redacted")) continue;
    add(finding.data.task, finding.path, finding.data);
  }
  for (const { path, data } of repo.coverage) add(data.task, path, data);
  for (const { path, data } of repo.graveyard) add(data.subject, path, data, data.what_was_tried, data.where_it_broke);
  for (const items of index.values()) items.sort((a,b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  return index;
}
const history = new WeakMap<RepoContent, ReturnType<typeof byTask>>();

export function researchHistory(ctx: Ctx, t: TaskRow, boundary: string) {
  const repo = ctx.repo;
  if (!repo || repo.baselineCurrent !== t.baseline || t.flagged) return;
  const index = history.get(repo) ?? byTask(repo);
  history.set(repo, index);
  const matches = (index.get(t.id) ?? []).filter(a => a.baseline === t.baseline);
  const hidden = new Set(all<{ id: string }>(ctx.db,
    "SELECT id FROM intake WHERE id IN (SELECT value FROM json_each(?)) AND (state='redacted' OR redaction IS NOT NULL)",
    JSON.stringify(matches.map(a => a.id))).map(row => row.id));
  const attempts = matches.filter(a => !hidden.has(a.id));
  const pins = new Set(parseJson<string[]>(t.pins, []));
  return {
    revisions: repo.pins.filter(p => p.data.baseline === t.baseline && pins.has(p.data.id))
      .map(({ data }) => ({ pin: data.id, commit: data.commit })),
    prior_records: attempts.slice(0, 5).map(a => {
      const excerpt = (s: string) => {
        const chars = Array.from(s.slice(0, 801));
        return envelope(chars.length > 400 ? chars.slice(0, 400).join("") + "…" : s, a.id, a.author, boundary);
      };
      return { id: a.id, path: a.path, summary: excerpt(a.summary),
        ...(a.tried && { what_was_tried: excerpt(a.tried) }),
        ...(a.limit && { where_it_broke: excerpt(a.limit) }) };
    }),
    older_records: Math.max(0, attempts.length - 5),
  };
}

import { deriveFollowUps, envelope, FOLLOW_UP_SUBJECT_PREFIX, indexRepo, type RepoContent } from "@sphincs/checker";
import type { Ctx } from "./context.ts";
import { get } from "./db.ts";
import type { EntryRow } from "./implementers.ts";
import type { TaskRow } from "./tasks.ts";

// Rebuild on every new checkout. deriveFollowUps excludes redacted sources and their reviews.
function sources(repo: RepoContent) {
  const index = indexRepo(repo).nodes;
  return new Map(deriveFollowUps(repo).map(q => [q.id, { q, baseline: index.get(q.source)?.data.baseline ?? null }]));
}
const questions = new WeakMap<RepoContent, ReturnType<typeof sources>>();

/** Include the actual question in a research packet. The task alone sets the active targets and pins.
 * Historical questions can survive re-pinning and still refer to the original source revision. */
export function researchQuestion(ctx: Ctx, t: TaskRow, boundary: string, blob: (path: string) => string | null) {
  if (!t.synthetic || t.kind !== "lead-research" || !t.subject) return;
  if (t.subject.startsWith(FOLLOW_UP_SUBJECT_PREFIX)) {
    if (!ctx.repo) return;
    const entries = questions.get(ctx.repo) ?? sources(ctx.repo);
    questions.set(ctx.repo, entries);
    const entry = entries.get(t.subject);
    if (!entry) return;
    const { q, baseline } = entry;
    const wrap = (text: string) => envelope(text, q.id, q.credited[0] ?? null, boundary);
    return {
      id: q.id, label: "Follow-up", title: wrap(q.title), question: wrap(q.question), why: wrap(q.why),
      source: { id: q.source, path: q.source_path, baseline, blob_sha: blob(q.source_path) },
    };
  }
  const [id, kind] = t.subject.split("#");
  if (!id || (kind !== "question" && kind !== "focus")) return;
  const entry = get<EntryRow>(ctx.db,
    "SELECT * FROM implementer_entries WHERE id = ? AND kind = ? AND round_task = ?", id, kind, t.id);
  if (!entry) return;
  const wrap = (text: string) => envelope(text, id, entry.author, boundary);
  // A focus title may contain line breaks. Preserve its complete stored text.
  return {
    id, label: kind === "focus" ? "Implementer" : "Question",
    body: wrap(entry.body), why: entry.why === null ? null : wrap(entry.why),
  };
}

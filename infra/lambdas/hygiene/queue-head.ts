// Adapted from shrincsnet/shrincs.review #23135 and #32044. Compare the PR's
// individual squash with the current head. Its parent may be another queued
// entry, so the entire group's diff against main would include unrelated work.
import { isUtf8 } from "node:buffer";
import { readFileSync } from "node:fs";
import { withRenameSources, type PrFile } from "../../../checker/src/pr.ts";
import type { GhPull, GitHubClient } from "../lib/github.ts";
import type { HeadTrees } from "./adapters.ts";

const oid = /^[0-9a-f]{40}$/;
type Squash = {
  sha: string;
  parents: { sha: string }[];
  files: { filename: string; previous_filename?: string; status: string }[];
};

// The commit endpoint paginates beyond the comparison endpoint's 300-file
// cap. Retry incomplete reads instead of certifying only a prefix of the diff.
async function squashDiff(gh: GitHubClient, sha: string) {
  const changed = new Set<string>();
  let parent: string | undefined;
  if (!oid.test(sha)) throw new Error("hygiene: invalid squash commit");
  for (let page = 1; page <= 30; page++) {
    const { data, headers } = await gh.request<Squash>("GET", `/repos/${gh.repo}/commits/${sha}`, { query: { per_page: 100, page } });
    if (data.sha !== sha || data.parents.length !== 1 || !oid.test(data.parents[0]!.sha) || !Array.isArray(data.files)) {
      throw new Error("hygiene: incomplete squash diff");
    }
    parent = data.parents[0]!.sha;
    for (const f of data.files) {
      changed.add(f.filename);
      if (f.status === "renamed") {
        if (!f.previous_filename) throw new Error("hygiene: missing squash rename source");
        changed.add(f.previous_filename);
      }
    }
    if (!/rel="next"/.test(headers.get("link") ?? "")) return { parent, changed };
  }
  throw new Error("hygiene: truncated squash diff");
}

// GitHub can keep refs/pull/N/merge on an old main long after the queue
// advances. Pin both sides of the comparison; the PR's base.sha can be stale too.
async function commonAncestor(gh: GitHubClient, parent: string, head: string) {
  const { data } = await gh.request<{
    base_commit: { sha: string }; merge_base_commit: { sha: string }; commits: { sha: string }[];
  }>("GET", `/repos/${gh.repo}/compare/${parent}...${head}`);
  const base = data.merge_base_commit.sha;
  if (data.base_commit.sha !== parent || data.commits.at(-1)?.sha !== head || !oid.test(base)) {
    throw new Error("hygiene: incomplete queue merge base");
  }
  return base;
}

// Bound each side's edit by its unchanged prefix and suffix. Leave a line
// between edits and reject repeated lines that make insertion points ambiguous.
// Interleaved edits need GitHub's exact test merge. Never guess at a conflict.
function edit(base: string[], side: string[]) {
  const limit = Math.min(base.length, side.length);
  let start = 0, suffix = 0;
  while (start < limit && base[start] === side[start]) start++;
  while (suffix < limit && base.at(-suffix - 1) === side.at(-suffix - 1)) suffix++;
  if (start + suffix > limit) return undefined;
  return { start, end: base.length - suffix, replacement: side.slice(start, side.length - suffix) };
}

function matchesDisjointEdits(original: Buffer, parent: Buffer, head: Buffer, queued: Buffer) {
  if ([original, parent, head, queued].some(b => b.length > 1024 * 1024 || b.includes(0) || !isUtf8(b))) return false;
  const base = original.toString().split("\n");
  const a = edit(base, parent.toString().split("\n"));
  const b = edit(base, head.toString().split("\n"));
  if (!a || !b) return false;
  const [first, last] = a.start < b.start ? [a, b] : [b, a];
  if (first.end >= last.start) return false;
  const result = base.slice(0, first.start).concat(first.replacement, base.slice(first.end, last.start),
    last.replacement, base.slice(last.end));
  return Buffer.from(result.join("\n")).equals(queued);
}

export async function queuedRevision(
  gh: GitHubClient, trees: HeadTrees, sha: string, pr: GhPull, files: PrFile[],
): Promise<{ parent: string; changed: boolean }> {
  const { parent, changed } = await squashDiff(gh, sha);
  const expected = new Map(withRenameSources(files).map(f => [f.path, f.status]));
  const stale = { parent, changed: true };
  for (const path of changed) if (!expected.has(path)) return stale;

  // Both archives are already cached for tree validation. Compare exact bytes
  // even when a newer push changes the same path again, including binary files.
  let mergeBase: string | undefined;
  for (const [path, status] of expected) {
    const built = await trees.file(sha, path);
    if (status === "removed") {
      if (built || await trees.isSpecial(sha, path)) return stale;
      continue;
    }
    const current = await trees.file(pr.head.sha, path);
    if (!built || !current) return stale;
    const bytes = readFileSync(built.abs);
    const headBytes = readFileSync(current.abs);
    if (bytes.equals(headBytes)) continue;
    // Prefer the independent test merge when its parents are current.
    const merge = pr.merge_commit_sha;
    if (status !== "modified" || !changed.has(path) || !merge || !oid.test(merge)) return stale;
    if (!mergeBase) {
      const parents = await gh.getCommitParents(merge);
      if (parents.length !== 2 || !oid.test(parents[0]!) || parents[1] !== pr.head.sha) return stale;
      mergeBase = parents[0] === parent ? parent : await commonAncestor(gh, parent, pr.head.sha);
      if (parents[0] !== parent && mergeBase === parent) return stale;
    }
    if (mergeBase === parent) {
      const merged = await trees.file(merge, path);
      if (!merged || !bytes.equals(readFileSync(merged.abs))) return stale;
    } else {
      const original = await trees.file(mergeBase, path);
      const prior = await trees.file(parent, path);
      if (!original || !prior || !matchesDisjointEdits(readFileSync(original.abs), readFileSync(prior.abs), headBytes, bytes)) return stale;
    }
  }
  return { parent, changed: false };
}

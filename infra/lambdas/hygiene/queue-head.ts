// Adapted from shrincsnet/shrincs.review #23135 and #32044. Compare the PR's
// individual squash with the current head. Its parent may be another queued
// entry, so the entire group's diff against main would include unrelated work.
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

export async function queuedRevision(
  gh: GitHubClient, trees: HeadTrees, sha: string, pr: GhPull, files: PrFile[],
): Promise<{ parent: string; changed: boolean }> {
  const { parent, changed } = await squashDiff(gh, sha);
  const expected = new Map(withRenameSources(files).map(f => [f.path, f.status]));
  const stale = { parent, changed: true };
  for (const path of changed) if (!expected.has(path)) return stale;

  // Both archives are already cached for tree validation. Compare exact bytes
  // even when a newer push changes the same path again, including binary files.
  let checkedMerge = false;
  for (const [path, status] of expected) {
    const built = await trees.file(sha, path);
    if (status === "removed") {
      if (built || await trees.isSpecial(sha, path)) return stale;
      continue;
    }
    const current = await trees.file(pr.head.sha, path);
    if (!built || !current) return stale;
    const bytes = readFileSync(built.abs);
    if (bytes.equals(readFileSync(current.abs))) continue;
    // A concurrent edit on main can legitimately change the merged bytes.
    // Accept those only when GitHub independently merged this exact head
    // into the same parent and produced the same file.
    const merge = pr.merge_commit_sha;
    if (status !== "modified" || !merge || !oid.test(merge)) return stale;
    if (!checkedMerge) {
      const parents = await gh.getCommitParents(merge);
      if (parents.length !== 2 || parents[0] !== parent || parents[1] !== pr.head.sha) return stale;
      checkedMerge = true;
    }
    const merged = await trees.file(merge, path);
    if (!merged || !bytes.equals(readFileSync(merged.abs))) return stale;
  }
  return { parent, changed: false };
}

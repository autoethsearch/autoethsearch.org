import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { PrFile } from "../../../checker/src/pr.ts";
import type { HeadTrees } from "../hygiene/adapters.ts";
import { queuedRevision } from "../hygiene/queue-head.ts";
import type { GhPull, GitHubClient } from "../lib/github.ts";

const parent = "a".repeat(40);
const group = "b".repeat(40);
const head = "c".repeat(40);
const merge = "d".repeat(40);
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function compare(files: PrFile[], built: Record<string, string>, options: {
  paths?: PrFile[];
  extraPage?: string;
  merged?: string;
  mergeParents?: string[];
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "queue-head-"));
  dirs.push(dir);
  const pr = { head: { sha: head }, merge_commit_sha: options.merged ? merge : null } as GhPull;
  const gh = {
    request: async (_method: string, _path: string, request: { query: { page: number } }) => {
      const first = request.query.page === 1;
      const paths: PrFile[] = first ? options.paths ?? files : [{ path: options.extraPage!, status: "added" }];
      return {
        headers: new Headers(options.extraPage && first ? { link: '<url>; rel="next"' } : {}),
        data: { sha: group, parents: [{ sha: parent }], files: paths.map(f => ({ filename: f.path, status: f.status, previous_filename: f.previous })) },
      };
    },
    getCommitParents: async () => options.mergeParents ?? [parent, head],
  } as unknown as GitHubClient;
  const trees = {
    file: async (sha: string, path: string) => {
      const value = sha === group ? built[path] : sha === head ? "current" : options.merged;
      if (value === undefined) return undefined;
      const abs = join(dir, sha);
      writeFileSync(abs, value);
      return { abs };
    },
    isSpecial: async () => false,
  } as unknown as HeadTrees;
  return queuedRevision(gh, trees, group, pr, files);
}

describe("each queue entry is checked against its own squash parent", () => {
  it.each(["added", "modified"] as const)("detects a newer push to the same %s path", async status => {
    const files = [{ path: "a", status }];
    expect(await compare(files, { a: "old" })).toEqual({ parent, changed: true });
    expect(await compare(files, { a: "current", unrelated: "predecessor" })).toEqual({ parent, changed: false });
    expect((await compare(files, {}, { paths: [] })).changed).toBe(true);
  });

  it("checks removals, both sides of renames, and earlier names absent from the current diff", async () => {
    const moved: PrFile[] = [{ path: "new", status: "renamed", previous: "old" }];
    expect((await compare(moved, { new: "current" })).changed).toBe(false);
    expect((await compare(moved, { old: "old", new: "current" })).changed).toBe(true);
    expect((await compare(moved, { new: "old" })).changed).toBe(true);
    expect((await compare(moved, { new: "current" }, { paths: [{ ...moved[0]!, previous: "other" }] })).changed).toBe(true);
    expect((await compare([{ path: "a", status: "removed" }], { a: "old" }, { paths: [] })).changed).toBe(true);
    expect((await compare(moved, { new: "current" }, { extraPage: "other" })).changed).toBe(true);
  });

  it("allows a merged edit to an existing file only with matching independent test merge bytes and parents", async () => {
    const files: PrFile[] = [{ path: "a", status: "modified" }];
    expect((await compare(files, { a: "combined" }, { merged: "combined" })).changed).toBe(false);
    expect((await compare(files, { a: "combined" }, { merged: "other" })).changed).toBe(true);
    expect((await compare(files, { a: "combined" }, { merged: "combined", mergeParents: [parent, group] })).changed).toBe(true);
  });
});

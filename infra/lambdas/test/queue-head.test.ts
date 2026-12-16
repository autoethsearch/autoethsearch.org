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
const ancestor = "e".repeat(40);
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function compare(files: PrFile[], built: Record<string, string>, options: {
  paths?: PrFile[];
  extraPage?: string;
  merged?: string;
  mergeParents?: string[];
  original?: string;
  prior?: string;
  current?: string;
  comparedHead?: string;
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "queue-head-"));
  dirs.push(dir);
  const pr = { head: { sha: head }, merge_commit_sha: options.merged ? merge : null } as GhPull;
  const gh = {
    repo: "autoethsearch/autoethsearch.org",
    request: async (_method: string, path: string, request: { query: { page: number } }) => {
      if (path.includes("/compare/")) {
        expect(path).toBe(`/repos/autoethsearch/autoethsearch.org/compare/${parent}...${head}`);
        return { data: { base_commit: { sha: parent }, merge_base_commit: { sha: ancestor },
          commits: [{ sha: options.comparedHead ?? head }] } };
      }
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
      const value = sha === group ? built[path] : sha === head ? options.current ?? "current"
        : sha === ancestor ? options.original : sha === parent ? options.prior : options.merged;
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

  it("accepts #122's cold status change when #140 also changed the file after the test merge", async () => {
    const files: PrFile[] = [{ path: "a", status: "modified" }];
    const original = "cached\nread\nleases\nold headers\n";
    const current = "async cached\nawait lookup\nread\nleases\nold headers\n";
    const prior = "cached\nread\nleases\nnew headers\n";
    const combined = "async cached\nawait lookup\nread\nleases\nnew headers\n";
    const opts = { merged: current, mergeParents: [ancestor, head], original, prior, current };
    expect((await compare(files, { a: combined }, opts)).changed).toBe(false);
    expect((await compare(files, { a: combined }, { ...opts, current: prior, prior: current })).changed).toBe(false);
    for (const a of [prior, combined.trimEnd(), combined.replace("await lookup", "old lookup"), combined + "extra"]) {
      expect((await compare(files, { a }, opts)).changed).toBe(true);
    }
    for (const override of [{ current: current + "new push" }, { prior: undefined }, { original: undefined },
      { mergeParents: [ancestor, group] }, { paths: [] }]) {
      expect((await compare(files, { a: combined }, { ...opts, ...override })).changed).toBe(true);
    }
    await expect(compare(files, { a: combined }, { ...opts, comparedHead: group })).rejects.toThrow("incomplete queue merge base");
  });

  it.each([
    ["a\nb\nc", "A\nb\nc", "X\nb\nc", "A\nX\nb\nc"],
    ["a\nb\nc", "A\nb\nc", "a\nB\nc", "A\nB\nc"],
    ["a\nb\nc", "a\na\nb\nc", "a\nb\nC", "a\na\nb\nC"],
    ["a\nb\0\nc", "A\nb\0\nc", "a\nb\0\nC", "A\nb\0\nC"],
  ])("rejects ambiguous or binary edits with a stale test merge (%#)", async (original, current, prior, combined) => {
    const opts = { merged: current, mergeParents: [ancestor, head], original, prior, current };
    expect((await compare([{ path: "a", status: "modified" }], { a: combined }, opts)).changed).toBe(true);
  });
});

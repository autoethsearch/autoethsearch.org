// Treat the checked-in active baseline as a read-only fixture. Neither GitHub
// nor the CLI writer participates in these candidate-generation tests.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { parseFrontMatter } from "../../checker/src/frontmatter.ts";
import { prepare, readBlobs } from "../ops/advance-baseline.ts";
import { assertReadOnly, loadPins, type GhRunner } from "../ops/upstream-drift.ts";

vi.mock("node:fs", async (original) => {
  const forbid = () => { throw new Error("Preparation must not write files"); };
  return { ...await original<typeof import("node:fs")>(), mkdirSync: vi.fn(forbid), writeFileSync: vi.fn(forbid) };
});
afterEach(() => {
  expect(mkdirSync).not.toHaveBeenCalled();
  expect(writeFileSync).not.toHaveBeenCalled();
});

const root = resolve(import.meta.dirname, "../..");
const { baseline, pins } = loadPins(root);
const current = pins[0]!.commit;
const n = Number(baseline.slice(1));
const next = "R" + (n + 1);
const today = "2026-12-20";
const head = "b".repeat(40);
const treeSha = "c".repeat(40);
const main = "repos/ethereum/lean-sphincs/commits/main";
const recursive = "repos/ethereum/lean-sphincs/git/trees/" + treeSha + "?recursive=1";
const proof = "formal/Proof/Additional.lean";
const paths = new Set([...pins.flatMap(p => Object.keys(p.paths)), proof, ".gitignore"]);
const entries = [...paths].map((path, i) => ({
  type: "blob", mode: "100644", path, sha: "e".repeat(34) + i.toString(16).padStart(6, "0"),
}));
const tree = { sha: treeSha, truncated: false, tree: entries };

function stub(first = head, last = first, snapshot = tree) {
  const calls: string[] = [];
  const gh: GhRunner = args => {
    assertReadOnly(args);
    const path = args.at(-1)!;
    expect(args).toEqual(["api", "-X", "GET", path]);
    calls.push(path);
    if (path === recursive) return JSON.stringify(snapshot);
    if (path !== main) throw new Error("Unexpected request " + path);
    return JSON.stringify({
      sha: calls.length === 1 ? first : last,
      commit: { committer: { date: "2026-12-19T13:00:00Z" }, tree: { sha: treeSha } },
    });
  };
  return { gh, calls };
}

it("returns no files for an unchanged head, without fetching a tree", () => {
  const { gh, calls } = stub(current);
  expect(prepare(root, gh, today).size).toBe(0);
  expect(calls).toEqual([main]);
});

it("prepares a reproducible next revision with fresh IDs, links and blobs, preserving all history", () => {
  const { gh, calls } = stub();
  const files = prepare(root, gh, today);
  expect(calls).toEqual([main, recursive, main]);
  expect(files).toEqual(prepare(root, stub().gh, today));
  expect([...files.keys()].filter(file => existsSync(join(root, file))).sort()).toEqual(["README.md", "baseline/CURRENT"]);
  expect(files.get("baseline/CURRENT")).toBe(next + "\n");
  expect(files.get("README.md")).toContain("baseline/" + next + "/README.md");
  expect(files.get("baseline/" + next + "/README.md")).toContain(head.slice(0, 12));
  const versions = JSON.parse(files.get("baseline/" + next + "/spec-versions.json")!);
  expect(versions.chain).toEqual([expect.objectContaining({
    commit: head, date: "2026-12-19", commits_behind_canonical: 0,
    used_by: pins.map(p => p.id.replace(baseline, next)),
  })]);
  const blobs = new Map(entries.map(e => [e.path, e.sha]));
  const ids = new Set([...files.keys()].filter(f => f.endsWith(".md")).map(f => basename(f, ".md")));
  const tasks = [...ids].filter(id => id.startsWith("TASK-"));
  const subjects = [...ids].filter(id => /^(COD|IMP|SPC)-/.test(id));
  expect(tasks).toHaveLength(35);
  expect(tasks).toContain("TASK-" + String(n * 200 + 1).padStart(6, "0"));
  expect(subjects).toHaveLength(20);
  expect(subjects.every(id => id.endsWith("-r" + (n + 1)))).toBe(true);
  expect(files.size).toBe(65); // 35 tasks, 20 subjects, 6 pins, 2 READMEs, revision map and CURRENT.
  for (const [file, text] of files) {
    if (!file.endsWith(".md") || file.endsWith("README.md")) continue;
    const { data } = parseFrontMatter(text, file);
    expect(data).toMatchObject({ id: basename(file, ".md"), baseline: next });
    expect(text).not.toContain(current);
    if (file.startsWith("baseline/")) {
      expect(data).toMatchObject({ commit: head, date_pinned: today });
      const mapped = data.paths as Record<string, string>;
      for (const [path, sha] of Object.entries(mapped)) expect(sha).toBe(blobs.get(path));
      if (file.endsWith("-proofs.md")) expect(mapped[proof]).toBe(blobs.get(proof));
      continue;
    }
    expect(data.agent).toMatchObject({tool:"baseline scheduler", model:"none", operator_reviewed:false});
    if (file.startsWith("tasks/")) expect(data).toMatchObject({created_by_pr:"m/upstream-" + head.slice(0,12), source:"baseline-change"});
    for (const ref of data.pins as { pin: string; path: string; blob: string; permalink: string }[]) {
      expect(ids.has(ref.pin)).toBe(true);
      expect(ref.blob).toBe(blobs.get(ref.path));
      expect(ref.permalink).toContain("/blob/" + head + "/" + ref.path);
    }
    for (const link of data.links as { target: string }[]) expect(ids.has(link.target)).toBe(true);
    for (const id of (data.targets ?? []) as string[]) expect(ids.has(id)).toBe(true);
  }
});

it("rejects a head that moves after reading the tree", () => {
  const { gh, calls } = stub(head, "d".repeat(40));
  expect(() => prepare(root, gh, today)).toThrow(/Upstream changed/);
  expect(calls).toEqual([main, recursive, main]);
});

it("rejects uncategorized additions and missing source files", () => {
  const prepareTree = (treeEntries: typeof entries) => prepare(root, stub(head, head, { ...tree, tree: treeEntries }).gh, today);
  expect(() => prepareTree([...entries, { ...entries[0]!, path: "unclassified.lean" }])).toThrow(/classification/);
  expect(() => prepareTree(entries.filter(e => e.path !== "formal/Scheme/Spec.lean"))).toThrow(/Missing referenced file/);
});

it("rejects incomplete, mismatched and malformed tree responses", () => {
  expect(() => readBlobs({ ...tree, truncated: true }, treeSha)).toThrow(/Incomplete/);
  expect(() => readBlobs(tree, head)).toThrow(/unexpected upstream tree/);
  const entry = entries[0]!;
  for (const invalid of [[entry, entry], [{ ...entry, path: "../outside" }], [{ ...entry, mode: "120000" }], [{ ...entry, sha: "short" }]]) {
    expect(() => readBlobs({ ...tree, tree: invalid }, treeSha)).toThrow(/Unexpected upstream entry/);
  }
});

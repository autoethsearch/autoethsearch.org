// Build a candidate in a clean checkout. Only public Git metadata is read.
// No checkout of upstream source, upstream commands, approval or publication.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { generateBaseline, readBlobs } from "../../checker/src/baseline-advance.ts";
export { readBlobs };
import { GENERATED_TASK_ID_FLOOR } from "../../checker/src/ids.ts";
import { mainPinCommit } from "../../checker/src/pins.ts";
import { loadPins, realGh, type GhRunner } from "./upstream-drift.ts";

const repo = "ethereum/lean-sphincs";
const sha = /^[a-f0-9]{40}$/;
export function prepare(root: string, gh: GhRunner, today: string, expectedHead?: string): Map<string, string> {
  const read = (file: string) => readFileSync(join(root, file), "utf8");
  const get = (path: string) => JSON.parse(gh(["api", "-X", "GET", "repos/" + repo + "/" + path]));
  const { baseline, pins } = loadPins(root);
  const old = mainPinCommit(baseline, pins);
  const n = Number(baseline.slice(1));
  if (!old || n < 1 || n * 200 + 115 >= GENERATED_TASK_ID_FLOOR) {
    throw new Error("Expected six consistent leanSPHINCS pins");
  }
  const main = get("commits/main");
  const head = main.sha;
  if (typeof head !== "string" || !sha.test(head)) throw new Error("Missing main commit");
  if (expectedHead !== undefined && expectedHead !== head) throw new Error("Unexpected upstream main commit");
  if (old === head) return new Map();
  const date = main.commit.committer.date.slice(0, 10);
  const tree = main.commit.tree.sha;
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !sha.test(tree)) throw new Error("Invalid commit metadata");
  const blobs = readBlobs(get("git/trees/" + tree + "?recursive=1"), tree);
  const generated = generateBaseline(read, file => existsSync(join(root, file)), baseline, pins, old, head, date, blobs, today);
  if (get("commits/main").sha !== head) throw new Error("Upstream changed during preparation");
  return generated;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const root = resolve(process.argv[2] ?? process.cwd());
  const day = process.argv[4] ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Invalid pin date");
  const files = prepare(root, realGh, day, process.argv[3]);
  for (const [path, content] of files) {
    mkdirSync(dirname(join(root,path)), { recursive: true });
    writeFileSync(join(root,path), content, { flag: path === "baseline/CURRENT" || path === "README.md" ? "w" : "wx" });
  }
  console.log(files.size ? "Prepared " + files.size + " files for review" : "Already current");
}

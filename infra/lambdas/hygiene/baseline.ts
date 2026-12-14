// Reconstruct the scheduler output from the trusted base and public Git
// metadata. No program or text from the proposed tree supplies the templates.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { generateBaseline, readBlobs } from "../../../checker/src/baseline-advance.ts";
import { parseFrontMatter } from "../../../checker/src/frontmatter.ts";
import { GENERATED_TASK_ID_FLOOR } from "../../../checker/src/ids.ts";
import type { PinFrontMatter } from "../../../checker/src/model.ts";
import { mainPinCommit } from "../../../checker/src/pins.ts";
import type { PrFile } from "../../../checker/src/pr.ts";
import type { GitHubClient } from "../lib/github.ts";
import type { FetchLike } from "../lib/ports.ts";
import type { HeadTrees } from "./adapters.ts";
import type { PrDetails } from "./handler.ts";

const SHA = /^[a-f0-9]{40}$/;
const branch = /^m\/upstream-[a-f0-9]{12}$/;
const upstream = "https://api.github.com/repos/ethereum/lean-sphincs/git/";

// 2 edits, 8 new baseline files, 20 new graph subjects, 35 new task seeds.
// Cheap screening only. Every path and byte must also match generateBaseline.
export function candidateShape(ref: string, files: PrFile[]): boolean {
  return branch.test(ref) && files.length === 65 && new Set(files.map(f => f.path)).size === files.length
    && files.every(f => !f.tree && !f.binary && f.previous === undefined && (
      f.path === "README.md" || f.path === "baseline/CURRENT" ? f.status === "modified" :
        f.status === "added" && /^(?:baseline\/R\d+\/|graph\/(?:code|implementations|spec)\/|tasks\/TASK-)/.test(f.path)
    ));
}

export async function expectedBaseline(
  gh: Pick<GitHubClient, "getCommitParents">, trees: Pick<HeadTrees, "root">, base: string,
  pr: PrDetails, contents: Record<string, string>, read: FetchLike,
): Promise<Map<string, string> | undefined> {
  try {
    if (!SHA.test(base) || !SHA.test(pr.head_sha) || !branch.test(pr.head_ref)) return;
    const parents = await gh.getCommitParents(pr.head_sha);
    if (parents.length !== 1 || parents[0] !== base) return;
    const root = await trees.root(base);
    const text = (path: string) => readFileSync(join(root, path), "utf8");
    const baseline = text("baseline/CURRENT").trim();
    if (!/^R[1-9]\d*$/.test(baseline)) return;
    const n = Number(baseline.slice(1));
    if (n * 200 + 115 >= GENERATED_TASK_ID_FLOOR) return;
    const dir = "baseline/" + baseline;
    const pins = readdirSync(join(root, dir)).filter(f => /^PIN-R\d+-.+\.md$/.test(f)).sort()
      .map(f => parseFrontMatter(text(dir + "/" + f)).data as unknown as PinFrontMatter);
    const old = mainPinCommit(baseline, pins);
    if (!old) return;

    // A scheduled run may cross midnight. Only the single calendar day
    // parameter comes from the signed candidate and must match across files.
    const next = "R" + (n + 1);
    const pin = contents[`baseline/${next}/PIN-${next}-spec.md`];
    if (!pin) return;
    const { date_pinned: today, commit } = parseFrontMatter(pin).data;
    if (typeof today !== "string" || !/^\d{4}-\d\d-\d\d$/.test(today) || new Date(today).toISOString().slice(0, 10) !== today
        || typeof commit !== "string" || !SHA.test(commit) || commit === old || pr.head_ref !== "m/upstream-" + commit.slice(0, 12)) return;

    // Three fixed, credential-free metadata reads per signed proposal. Share a
    // single timeout and reject redirects, truncated trees and a stale target.
    const signal = AbortSignal.timeout(8_000);
    const get = async <T>(path: string): Promise<T> => {
      const response = await read(upstream + path, { method: "GET", signal, redirect: "error",
        headers: { "User-Agent": "sphincs-review-hygiene", Accept: "application/vnd.github+json", "Cache-Control": "no-cache" } });
      if (!response.ok) throw new Error("Upstream metadata unavailable");
      return await response.json() as T;
    };
    const ref = await get<{ ref: string; object: { type: string; sha: string } }>("ref/heads/main");
    if (ref.ref !== "refs/heads/main" || ref.object.type !== "commit" || ref.object.sha !== commit) return;
    const info = await get<{ sha: string; tree: { sha: string }; committer: { date: string } }>("commits/" + commit);
    if (info.sha !== commit || typeof info.tree.sha !== "string" || !SHA.test(info.tree.sha)
        || typeof info.committer.date !== "string" || !/^\d{4}-\d\d-\d\dT/.test(info.committer.date)) return;
    const date = new Date(info.committer.date).toISOString().slice(0, 10);
    const tree = await get<Parameters<typeof readBlobs>[0]>("trees/" + info.tree.sha + "?recursive=1");
    return generateBaseline(text, file => existsSync(join(root, file)), baseline, pins, old, commit, date, readBlobs(tree, info.tree.sha), today);
  } catch {
    // Any missing evidence retains the independent approval path.
    return undefined;
  }
}

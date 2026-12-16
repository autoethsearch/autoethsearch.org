import { createHash } from "node:crypto";
import { ownerApproved } from "../../checker/src/protocol-review.ts";
import { readFileSync } from "node:fs";
import { githubRelease, type GitHubRelease } from "../../checker/src/github-release.ts";

const repo = "autoethsearch/autoethsearch.org";

// Public release data only. Runs on protected main, never executes PR code.
// Bind the evidence to both the reviewed head and the actual squash merge.
export async function verifyProtocolReview(release: GitHubRelease, request = fetch) {
  async function get<T>(path: string): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
    if (process.env.GH_TOKEN) headers.Authorization = "Bearer " + process.env.GH_TOKEN;
    const r = await request(`https://api.github.com/repos/${repo}/${path}`, {
      headers, redirect: "error", signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(`Cannot check protocol approval (HTTP ${r.status})`);
    return r.json() as Promise<T>;
  }
  const route = `pulls/${release.pr}`;
  const pr = await get<{ merged: boolean; number: number; base: { repo: { id: number }; ref: string };
    head: { sha: string }; user: { id: number }; merge_commit_sha: string }>(route);
  if (!pr.merged || pr.number !== release.pr || pr.base?.repo?.id !== 1494257570 ||
      pr.base.ref !== "main" || !Number.isSafeInteger(pr.user?.id) ||
      ![pr.head?.sha, pr.merge_commit_sha].every(sha => typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha))) {
    throw new Error("Protocol PR must have merged into Autoethsearch main");
  }
  const reviews = [];
  for (let page = 1; ; page++) {
    if (page > 30) throw new Error("Incomplete protocol review history");
    const rows = await get(`${route}/reviews?per_page=100&page=${page}`);
    if (!Array.isArray(rows)) throw new Error("Missing GitHub reviews");
    reviews.push(...rows);
    if (rows.length < 100) break;
  }
  if (!ownerApproved(reviews, pr.user.id, pr.head.sha)) throw new Error("Missing protocol approval by 0xFredrik");
  for (const sha of [pr.head.sha, pr.merge_commit_sha]) {
    const file = await get<{ type: string; encoding: string; content: string }>(`contents/protocol/protocol.txt?ref=${sha}`);
    if (file.type !== "file" || file.encoding !== "base64" ||
        createHash("sha256").update(Buffer.from(file.content, "base64")).digest("hex") !== release.sha256) {
      throw new Error("Published protocol differs from GitHub review");
    }
  }
}

if (process.argv[1]?.endsWith("/verify-protocol-review.ts")) {
  const project = JSON.parse(readFileSync("config/project.json", "utf8"));
  const version = project.protocolVersion;
  const text = readFileSync("protocol/protocol.txt");
  if (process.env.GITHUB_REPOSITORY !== repo || process.env.GITHUB_REF !== "refs/heads/main" ||
      !/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Expected the protected main build");
  for (const path of ["protocol.txt", "swarm/protocol.txt", `swarm/protocol-${version}.txt`]) {
    if (!text.equals(readFileSync("site/dist/" + path))) throw new Error("Protocol mirror mismatch");
  }
  // 1.2.6 was already released before PR-based authorization. Its signature
  // is checked in live-snapshot. Require a reviewed PR for every successor.
  if (version !== "1.2.6") {
    const record = githubRelease(".", version, text, true);
    if (!record) throw new Error("Missing GitHub release record");
    await verifyProtocolReview(record);
  }
}

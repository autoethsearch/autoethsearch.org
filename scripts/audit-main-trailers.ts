// Post-merge audit of main (REQ-541, ADR 5093). Platform squashes are
// exempt from trailers only when the complete change qualifies.
//
//   bun scripts/audit-main-trailers.ts [<rev-range>] [--json]
//   bun scripts/audit-main-trailers.ts 367cb3c..origin/main      # default range: origin/main -20 commits
//
// Exit 0 when every commit passes, 1 when any fails, 2 on usage or git errors.
import { spawnSync } from "node:child_process";
import { parse } from "yaml";
import { checkMainCommits, isSimplePlatformChange, isSiteOrDocsChange } from "../checker/src/pr.ts";

export interface AuditRow {
  sha: string;
  subject: string;
  ok: boolean;
  rules: string[];
}

/** Parse `git log -z --format=%H%x1f%B` output into commits. */
export function parseGitLog(out: string): { sha: string; message: string }[] {
  return out
    .split("\0")
    .map((r) => r.replace(/^\n+/, ""))
    .filter((r) => r.includes("\x1f"))
    .map((r) => {
      const [sha, ...rest] = r.split("\x1f");
      return { sha: (sha ?? "").trim(), message: rest.join("\x1f") };
    });
}

// Inspect the whole squash, including both sides of renames. A missing parent (e.g. a
// shallow checkout) or unreadable diff cannot establish eligibility for the exception.
function platformSquash(sha: string, cwd: string): boolean {
  if (!/^[0-9a-f]{40}$/.test(sha)) return false;
  const diff = spawnSync("git", ["diff-tree", "-r", "--no-renames", "--name-only", "-z", `${sha}^`, sha, "--"], { cwd, encoding: "utf8" });
  if (diff.status !== 0 || diff.error || !diff.stdout.endsWith("\0")) return false;
  const files = diff.stdout.slice(0, -1).split("\0").map((path) => ({ path }));
  if (isSiteOrDocsChange(files)) return true;
  // Use the policy in force before this squash, even after development mode is switched off.
  const prior = spawnSync("git", ["show", `${sha}^:policy/paths.yaml`], { cwd, encoding: "utf8" });
  if (prior.status !== 0 || prior.error) return false;
  try {
    const paths = parse(prior.stdout);
    return Array.isArray(paths?.platform) && isSimplePlatformChange(files, { paths });
  } catch {
    return false;
  }
}

export function audit(commits: { sha: string; message: string }[], cwd = process.cwd()): AuditRow[] {
  return commits.map((c) => {
    const subject = c.message.split("\n")[0] ?? "";
    let issues = checkMainCommits([c]);
    if (issues.length && /\(#\d+\)$/.test(subject) && platformSquash(c.sha, cwd)) issues = [];
    return { sha: c.sha, subject, ok: issues.length === 0, rules: issues.map((i) => i.rule) };
  });
}

function main(argv: string[]): number {
  const json = argv.includes("--json");
  const pos = argv.filter((a) => !a.startsWith("--"));
  if (pos.length > 1 || argv.some((a) => a.startsWith("--") && a !== "--json")) {
    console.error("usage: bun scripts/audit-main-trailers.ts [<rev-range>] [--json]");
    return 2;
  }
  const range = pos.length ? [pos[0]!] : ["-20", "origin/main"];
  const r = spawnSync("git", ["log", "--no-merges", "-z", "--format=%H%x1f%B", ...range, "--"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    console.error(r.stderr.trim() || "git log failed");
    return 2;
  }
  const rows = audit(parseGitLog(r.stdout));
  if (json) console.log(JSON.stringify(rows, null, 2));
  else for (const x of rows) console.log(`${x.ok ? "ok  " : "FAIL"} ${x.sha.slice(0, 12)} ${x.subject}${x.ok ? "" : `  [${x.rules.join(", ")}]`}`);
  const bad = rows.filter((x) => !x.ok).length;
  if (!json) console.log(`${bad ? "FAIL" : "ok"}: ${rows.length} commit(s), ${bad} without the trailers`);
  return bad ? 1 : 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));

// Adapted from shrincsnet/shrincs.review #32044. A contributor (including
// a maintainer doing participant work) cannot confer rights by editing YAML.
import { parseFrontMatter } from "../../../checker/src/frontmatter.ts";
import { err, type Issue } from "../../../checker/src/issues.ts";
import type { BranchInfo, PrFile } from "../../../checker/src/pr.ts";

function record(path: string) {
  return !path.includes("/evidence/") && /\/(?:finding|withdrawal|(?:REV|CON|SPC|COD|IMP|QST|EXP|PRF|TVS|ADP|TASK|LEAD|GRV|COV)-[^/]+)\.md$/.test(path);
}

function subject(branch: BranchInfo) {
  if (branch.kind === "withdrawal" || branch.kind === "amendment") return `findings/${branch.finding}/finding.md`;
  return undefined;
}

export function recordBasePaths(branch: BranchInfo, files: PrFile[]) {
  const paths = new Set(files.filter(f => f.status === "modified" && record(f.path)).map(f => f.path));
  const target = subject(branch);
  if (target) paths.add(target); // Also required for evidence-only amendments.
  return paths;
}

function metadata(text: string | undefined, path: string) {
  if (!text) return undefined;
  try {
    return parseFrontMatter(text, path).data;
  } catch {
    return undefined;
  }
}

export function recordOwnership(
  branch: BranchInfo, author: number, files: PrFile[], contents: Record<string, string>, base: ReadonlyMap<string, string>,
): Issue[] {
  const out: Issue[] = [];
  const target = subject(branch);
  if (target) {
    const data = metadata(base.get(target), target);
    if (!data || data.id !== branch.finding || !Array.isArray(data.authors)) {
      out.push(err(target, "gate.missing-base-finding", "The original finding could not be verified."));
    } else if (!data.authors.includes(author)) {
      out.push(err(target, "gate.not-finding-author", "Only an author of the original finding can amend or withdraw it."));
    }
  }

  const newFindings = new Set(files.filter(f => f.status === "added").map(f => f.path));
  for (const { path, status } of files) {
    if (path.startsWith("people/") && path !== `people/u${author}.md`) {
      out.push(err(path, "paths.foreign-profile", "Only the profile owner can edit this file."));
    }
    const evidence = /^(findings\/FND-\d+)\/evidence\//.exec(path);
    if (evidence && branch.kind !== "amendment" && !newFindings.has(`${evidence[1]}/finding.md`)) {
      out.push(err(path, "paths.immutable-evidence", "Change existing evidence through an amendment."));
    }
    if (!record(path)) continue;
    const after = metadata(contents[path], path);
    if (status === "added" || status === "renamed") {
      // The tree validator checks required fields and their types.
      if (Array.isArray(after?.authors) && after.authors[0] !== author) {
        out.push(err(path, "gate.author-mismatch", "The first author must match the pull request author."));
      }
      continue;
    }
    if (status !== "modified") continue;
    if ((path.startsWith("findings/FND-") || path.startsWith("reviews/")) &&
        !(branch.kind === "amendment" && path === target)) {
      out.push(err(path, "paths.immutable-record", "Only an amendment can edit an existing finding. Reviews and withdrawals are immutable."));
      continue;
    }
    const before = metadata(base.get(path), path);
    if (!before || !after || before.id !== after.id || before.created !== after.created ||
        JSON.stringify(before.authors) !== JSON.stringify(after.authors)) {
      out.push(err(path, "gate.immutable-metadata", "Keep the original record ID, creation date and authors."));
    }
  }
  return out;
}

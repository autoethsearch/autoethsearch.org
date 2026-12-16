// Run this from trusted code at the base revision. Only read data from the
// candidate tree, without checking it out, installing packages or following links.
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { parseProjectFile } from "./validate.mjs";
import { validateNewProject, validateProject } from "./schema.mjs";

const directory = "autoresearch/projects";
const sha = /^[a-f0-9]{40}$/;

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, maxBuffer: 8 * 1024 * 1024 });
}

function entries(cwd, ...args) {
  return git(cwd, ...args).toString().split("\0").filter(Boolean);
}

function catalogAt(cwd, rev) {
  const tree = entries(cwd, "ls-tree", "--full-tree", "-rlz", rev, "--", directory);
  return tree.map(entry => {
    const row = /^100644 blob ([0-9a-f]{40}) +(\d+)\tautoresearch\/projects\/([a-z0-9-]+\.json)$/.exec(entry);
    if (!row || Number(row[2]) > 65536) throw new Error("Expected regular project JSON files up to 64 KiB.");
    try {
      return parseProjectFile(row[3], git(cwd, "cat-file", "blob", row[1]));
    } catch (error) {
      throw new Error(row[3] + " — " + error.message, { cause: error });
    }
  });
}

// Resolving a commit in a fork network alone does not establish membership.
// The exact pin must be the common ancestor of itself and upstream HEAD.
export async function verifyPin(project, request = fetch) {
  validateProject(project);
  for (const source of [project,...(project.sources ?? [])]) await verifySource(source,request);
}

async function verifySource({ repository, revision }, request) {
  const url = `https://api.github.com/repos/${repository}/compare/${revision}...HEAD?per_page=1`;
  const response = await request(url, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Ethereum-Autoresearch-catalog" },
    redirect: "error", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Could not verify ${repository} at ${revision} (HTTP ${response.status}).`);
  const data = await response.json();
  if (data.base_commit?.sha !== revision || data.merge_base_commit?.sha !== revision ||
      !["identical", "ahead"].includes(data.status)) {
    throw new Error(`${revision} is outside the default branch history of ${repository}.`);
  }
}

// Existing questions may gain a brief at the same pin. Keep those instructions
// stable once reports and assignments can refer to part IDs.
export function checkTaskUpdate(prior, next) {
  for (const task of next.tasks) {
    const old = prior.tasks.find(t => t.id === task.id);
    if (!old) continue;
    if (["title", "question", "kind", "points"].some(k => old[k] !== task[k])
        || (old.brief && !isDeepStrictEqual(task.brief, old.brief))) {
      throw new Error(`${next.id}/${task.id} needs a new task ID for changed work at this revision.`);
    }
  }
}

export async function checkProjects(base, candidate, { cwd = process.cwd(), request = fetch } = {}) {
  if (!sha.test(base) || !sha.test(candidate)) throw new Error("Provide two full commit SHAs.");
  const paths = entries(cwd, "diff", "--name-only", "-z", "--no-renames", base, candidate, "--");
  const project = path => path === directory || path.startsWith(directory + "/");
  if (!paths.some(project)) return [];
  if (!paths.every(project)) throw new Error("Submit project data separately from other changes.");

  const previous = new Map(catalogAt(cwd, base).map(p => [p.id, p]));
  const proposed = catalogAt(cwd, candidate);
  const proposedIds = new Set(proposed.map(p => p.id));
  for (const id of previous.keys()) {
    if (!proposedIds.has(id)) throw new Error("Pause " + id + " to preserve its project and evidence links.");
  }
  const changed = [];
  for (const p of proposed) {
    const prior = previous.get(p.id);
    if (!paths.includes(directory + "/" + p.id + ".json")) continue;
    if (!prior) validateNewProject(p);
    if (prior && prior.repository !== p.repository) throw new Error(p.id + " cannot change repositories.");
    if (prior) {
      const migrating = prior.version === undefined &&
        isDeepStrictEqual(p, { ...prior, schemaVersion: 1, version: 1 });
      if (!migrating && !(p.version > (prior.version ?? 1))) {
        throw new Error(p.id + " must increase version from " + (prior.version ?? 1) + " for every edit.");
      }
    }
    if (!prior || prior.revision !== p.revision) {
      await verifyPin(p, request);
    } else {
      if (!isDeepStrictEqual(prior.sources ?? [], p.sources ?? [])) {
        throw new Error(p.id + " requires a new primary revision for a different source set.");
      }
      checkTaskUpdate(prior, p);
    }
    changed.push(p);
  }
  return changed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const changes = await checkProjects(process.argv[2], process.argv[3]);
    for (const p of changes) console.log(`${p.id} — ${p.status}, ${p.tasks.length} task${p.tasks.length === 1 ? "" : "s"} at ${p.repository}@${p.revision}`);
    console.log("Catalog check passed.");
  } catch (error) {
    // Keep malformed JSON from creating additional workflow log commands.
    console.error("Catalog check failed — " + error.message.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").slice(0, 500));
    process.exitCode = 1;
  }
}

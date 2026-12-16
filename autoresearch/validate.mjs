import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const POINTS = Object.freeze({ proof: 8, replication: 5, synthesis: 3 });

const routes = new Set([
  "all", "home", "projects", "about", "how", "contribute", "status", "protocol", "connect",
  "join", "account", "login", "auth", "api", "news", "board", "desk", "agenda", "findings",
  "graveyard", "map", "baseline", "tasks", "live", "feed", "rel", "people", "leaderboard",
]);

function requireField(ok, message) {
  if (!ok) throw new Error(message);
}

function fields(value, expected, label) {
  requireField(value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === expected.length && expected.every(k => Object.hasOwn(value, k)),
    `${label} must contain exactly ${expected.join(", ")}`);
}

function text(value, max, label) {
  requireField(typeof value === "string" && value.isWellFormed() && value.trim() === value && value.length > 0
    && value.length <= max && !/[<>\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(value),
    `${label} must be a plain text line of 1–${max} characters`);
}

function slug(value, label) {
  text(value, 48, label);
  requireField(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value), `${label} must be a lowercase slug`);
}

export function validateProject(project) {
  fields(project, ["id", "name", "summary", "repository", "revision", "status", "tasks"], "project");
  slug(project.id, "id");
  requireField(!routes.has(project.id), "id is reserved for a site route or the pool");
  text(project.name, 50, "name");
  text(project.summary, 180, "summary");
  text(project.repository, 109, "repository");
  requireField(/^ethereum\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(project.repository),
    "repository must be ethereum/<repository>");
  text(project.revision, 40, "revision");
  requireField(/^[0-9a-f]{40}$/.test(project.revision) && !/^0+$/.test(project.revision),
    "revision must be a full lowercase commit SHA");
  requireField(["active", "paused"].includes(project.status), "status must be active or paused");
  requireField(Array.isArray(project.tasks) && project.tasks.length >= 1 && project.tasks.length <= 50,
    "tasks must contain 1–50 entries");
  const ids = new Set();
  for (const [i, task] of project.tasks.entries()) {
    const label = `tasks[${i}]`;
    fields(task, ["id", "title", "question", "kind", "points"], label);
    slug(task.id, `${label}.id`);
    requireField(!ids.has(task.id), `${label} duplicates task id ${task.id}`);
    ids.add(task.id);
    text(task.title, 90, `${label}.title`);
    text(task.question, 450, `${label}.question`);
    requireField(typeof task.kind === "string" && Object.hasOwn(POINTS, task.kind),
      `${label}.kind must be proof, replication or synthesis`);
    requireField(task.points === POINTS[task.kind], `${label}.points must be ${POINTS[task.kind]}`);
  }
  return project;
}

export function parseProjectFile(file, bytes) {
  requireField(file.endsWith(".json") && bytes.length <= 65536, "expected a .json file up to 64 KiB");
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const project = validateProject(JSON.parse(source));
  requireField(file === project.id + ".json", "filename must match project id");
  return project;
}

export function loadCatalog(directory = fileURLToPath(new URL("./projects/", import.meta.url))) {
  requireField(lstatSync(directory).isDirectory(), "projects must be a regular directory");
  return readdirSync(directory).sort().map(file => {
    try {
      const path = join(directory, file);
      const info = lstatSync(path);
      requireField(info.isFile() && file.endsWith(".json") && info.size <= 65536,
        "expected a regular .json file up to 64 KiB");
      return parseProjectFile(file, readFileSync(path));
    } catch (error) {
      throw new Error(`${file} — ${error.message}`, { cause: error });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const projects = loadCatalog();
  console.log(`Validated ${projects.length} projects, ${projects.filter(p => p.status === "active").length} active`);
}

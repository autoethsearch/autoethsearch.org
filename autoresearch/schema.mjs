// Shared by the browser project preview, trusted PR checker and assignment engine.
export const POINTS = Object.freeze({ proof: 8, replication: 5, synthesis: 3 });

const routes = new Set([
  "all", "home", "projects", "about", "how", "contribute", "status", "protocol", "connect",
  "join", "account", "login", "auth", "api", "news", "board", "desk", "agenda", "findings",
  "assessment", "questions", "leads", "queue", "operations", "data", "governance", "learn", "notices", "progress", "share", "releases",
  "commons", "decisions", "graveyard", "map", "baseline", "tasks", "live", "feed", "rel", "people", "leaderboard",
]);

export function requireField(ok, message) {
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

function validateBrief(brief, label) {
  const keys = ["scope", "exclusions", "evidence", "doneWhen"];
  const withParts = brief && Object.hasOwn(brief, "parts");
  fields(brief, withParts ? [...keys, "parts"] : keys, label);
  for (const key of keys) text(brief[key], 450, `${label}.${key}`);
  if (!withParts) return;
  requireField(Array.isArray(brief.parts) && brief.parts.length >= 2 && brief.parts.length <= 8,
    `${label}.parts must contain 2–8 entries`);
  const ids = new Set(), focuses = new Set();
  for (const [i, part] of brief.parts.entries()) {
    const path = `${label}.parts[${i}]`;
    const confirm = part && Object.hasOwn(part, "confirm");
    fields(part, confirm ? ["id", "focus", "confirm"] : ["id", "focus"], path);
    slug(part.id, path + ".id");
    text(part.focus, 240, path + ".focus");
    if (confirm) requireField(typeof part.confirm === "boolean", path + ".confirm must be a boolean");
    const focus = part.focus.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ");
    requireField(!ids.has(part.id) && !focuses.has(focus), path + " needs a distinct ID and focus");
    ids.add(part.id);
    focuses.add(focus);
  }
}

// A brief describes the expected evidence. Only a reviewer can judge whether it is sufficient.
export function briefWarnings(brief, evidence = {}) {
  const warnings = [];
  if (brief) {
    if (!evidence.assumptions) warnings.push("State the assumptions behind this result.");
    if (!evidence.limits) warnings.push("Explain what remains outside this result’s scope.");
  }
  return warnings;
}

function communicationLink(value) {
  text(value, 2048, "communicationUrl");
  const invalid = "communicationUrl must be an absolute HTTPS link without credentials";
  // A browser can normalize empty credentials and backslashes away during parsing.
  requireField(/^https:\/\/[^/?#@\s\\]+(?:[/?#]|$)/i.test(value) && !/[\s\\]/u.test(value), invalid);
  let url, decoded;
  try {
    url = new URL(value);
    decoded = decodeURIComponent(value);
  } catch {
    throw new Error(invalid);
  }
  requireField(url.protocol === "https:" && !url.username && !url.password, invalid);
  text(decoded, 2048, "communicationUrl");
}

export function isProjectRepository(repository) {
  return typeof repository === "string" && repository.length <= 109 &&
    (repository === "leanEthereum/leanVM" || /^ethereum\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(repository));
}

export function validateNewProject(project) {
  validateProject(project);
  requireField(project.schemaVersion === 1 && project.version === 1,
    "New projects must start with schemaVersion 1 and version 1");
  return project;
}

export function validateProject(project) {
  const keys = ["id", "name", "summary", "repository", "revision", "status", "tasks"];
  // Old catalog snapshots without either field are implicitly schema 1, version 1.
  const legacy = project && !Object.hasOwn(project, "schemaVersion") && !Object.hasOwn(project, "version");
  if (!legacy) keys.push("schemaVersion", "version");
  if (project && Object.hasOwn(project, "communicationUrl")) keys.push("communicationUrl");
  if (project && Object.hasOwn(project, "steward")) keys.push("steward");
  if (project && Object.hasOwn(project, "sources")) keys.push("sources");
  if (project && Object.hasOwn(project, "points")) keys.push("points");
  fields(project, keys, "project");
  if (Object.hasOwn(project,"points")) {
    fields(project.points, Object.keys(POINTS), "points");
    for (const [k,v] of Object.entries(project.points)) {
      requireField(Number.isInteger(v) && v >= 1 && v <= 20, "points." + k + " must be 1–20");
    }
  }
  if (Object.hasOwn(project,"sources")) {
    requireField(Array.isArray(project.sources) && project.sources.length <= 8, "List up to eight sources");
    const repos = new Set([String(project.repository).toLowerCase()]);
    for (const source of project.sources) {
      fields(source, ["repository","revision","name"], "source");
      text(source.name, 50, "source.name");
      requireField(isProjectRepository(source.repository) && !repos.has(source.repository.toLowerCase()), "Invalid or duplicate source repository");
      repos.add(source.repository.toLowerCase());
      text(source.revision,40,"source.revision");
      requireField(/^[a-f0-9]{40}$/.test(source.revision) && !/^0+$/.test(source.revision), "Invalid source revision");
    }
  }
  if (!legacy) {
    requireField(project.schemaVersion === 1, "schemaVersion must be 1");
    requireField(Number.isSafeInteger(project.version) && project.version > 0, "version must be a positive safe integer");
  }
  if (Object.hasOwn(project, "communicationUrl")) communicationLink(project.communicationUrl);
  if (Object.hasOwn(project, "steward")) {
    text(project.steward, 39, "steward");
    requireField(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(project.steward),
      "steward must be a GitHub login without the @ prefix");
  }
  slug(project.id, "id");
  requireField(!routes.has(project.id), "id is reserved for a site route or the pool");
  text(project.name, 50, "name");
  text(project.summary, 180, "summary");
  text(project.repository, 109, "repository");
  requireField(isProjectRepository(project.repository),
    "repository must be ethereum/<repository> or leanEthereum/leanVM");
  text(project.revision, 40, "revision");
  requireField(/^[0-9a-f]{40}$/.test(project.revision) && !/^0+$/.test(project.revision),
    "revision must be a full lowercase commit SHA");
  requireField(["active", "paused"].includes(project.status), "status must be active or paused");
  requireField(Array.isArray(project.tasks) && project.tasks.length >= 1 && project.tasks.length <= 50,
    "tasks must contain 1–50 entries");
  const ids = new Set();
  for (const [i, task] of project.tasks.entries()) {
    const label = `tasks[${i}]`;
    const optional = ["slots","methods","priority","dependsOn","brief"].filter(key => task && Object.hasOwn(task,key));
    fields(task, ["id", "title", "question", "kind", "points", ...optional], label);
    if ("brief" in task) validateBrief(task.brief, label + ".brief");
    if ("slots" in task) requireField(Number.isInteger(task.slots) && task.slots >= 1 && task.slots <= 100,
      label + ".slots must be 1–100");
    if ("priority" in task) requireField(Number.isInteger(task.priority) && task.priority >= 0 && task.priority <= 100,
      label + ".priority must be 0–100");
    if ("methods" in task) requireField(Array.isArray(task.methods) && task.methods.length > 0 &&
      new Set(task.methods).size === task.methods.length &&
      task.methods.every(k => typeof k === "string" && Object.hasOwn(POINTS,k)), label + ".methods must be distinct research methods");
    if ("dependsOn" in task) requireField(Array.isArray(task.dependsOn) && new Set(task.dependsOn).size === task.dependsOn.length,
      label + ".dependsOn must list distinct task IDs");
    slug(task.id, `${label}.id`);
    requireField(!ids.has(task.id), `${label} duplicates task id ${task.id}`);
    ids.add(task.id);
    text(task.title, 90, `${label}.title`);
    text(task.question, 450, `${label}.question`);
    requireField(typeof task.kind === "string" && Object.hasOwn(POINTS, task.kind),
      `${label}.kind must be proof, replication or synthesis`);
    const points = (project.points ?? POINTS)[task.kind];
    requireField(task.points === points, `${label}.points must be ${points}`);
  }
  const done = new Set(), visiting = new Set();
  function visit(id) {
    requireField(ids.has(id), "dependsOn must refer to an existing task");
    if (done.has(id)) return;
    requireField(!visiting.has(id), "dependsOn cannot contain a cycle");
    visiting.add(id);
    for (const dep of project.tasks.find(t => t.id === id).dependsOn ?? []) visit(dep);
    visiting.delete(id);
    done.add(id);
  }
  for (const id of ids) visit(id);
  return project;
}

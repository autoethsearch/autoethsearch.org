import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadCatalog, validateProject } from "./validate.mjs";

const examples = fileURLToPath(new URL("./examples/", import.meta.url));
const template = loadCatalog(examples).find(p => p.id === "hegota");

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "autoresearch-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("accepts the exact leanVM source without allowing arbitrary repositories", () => {
  const repository = "leanEthereum/leanVM";
  assert.equal(validateProject({ ...template, repository }).repository, repository);
  for (const other of ["leanEthereum/other", "leanEthereum/leanVM.git", "example/leanVM", repository + "/tree/main"]) {
    assert.throws(() => validateProject({ ...template, repository: other }), /repository/);
  }
});

test("the catalog includes each real project and keeps the Hegota example separate", () => {
  const catalog = loadCatalog();
  for (const id of ["lean-sphincs", "lean-xmss"]) {
    assert.ok(catalog.some(p => p.id === id));
  }
  assert.equal(template.status, "paused");
  assert.deepEqual(catalog.map(p => p.id + ".json"), readdirSync(new URL("./projects/", import.meta.url)).sort());
});

test("adding plain JSON is sufficient, including repeated task IDs across projects", t => {
  const dir = fixture(t);
  const added = { ...template, id: "another-project", status: "active" };
  for (const p of [template, added]) writeFileSync(join(dir, p.id + ".json"), JSON.stringify(p));
  assert.deepEqual(loadCatalog(dir), [added, template]);
});

test("a filename uniquely identifies one project and must match its ID", t => {
  const dir = fixture(t);
  writeFileSync(join(dir, "wrong.json"), JSON.stringify(template));
  assert.throws(() => loadCatalog(dir), /wrong.json.*filename/);
});

test("project discovery rejects symlinks", t => {
  const dir = fixture(t);
  symlinkSync(join(examples, "hegota.json"), join(dir, "hegota.json"));
  assert.throws(() => loadCatalog(dir), /regular/);
});

test("reject mutable sources, unsupported fields and ambiguous task identities", () => {
  for (const patch of [
    { revision: "main" }, { revision: "0".repeat(40) }, { repository: "ethereum/../other" },
    { repository: "ethereum.invalid/x" }, { repository: "ethereum/x?target" },
    { status: "pending" }, { id: "all" }, { id: "Dot.Dot" }, { run: "arbitrary" },
    { name: "<b>Hegota</b>" }, { summary: "first\nsecond" },
    { tasks: [] }, { tasks: [...template.tasks, ...template.tasks] },
  ]) assert.throws(() => validateProject({ ...template, ...patch }), Error);
});

test("a task can only request a known kind at the fixed reward", () => {
  for (const patch of [
    { kind: "constructor" }, { kind: ["synthesis"] }, { points: "3" }, { points: 999 },
    { kind: "proof", points: 3 }, { command: "untrusted" }, { question: " " },
  ]) {
    const task = { ...template.tasks[0], ...patch };
    assert.throws(() => validateProject({ ...template, tasks: [task] }), /tasks\[0\]/);
  }
});

test("site routes, malformed text and invalid UTF-8 cannot become project data", t => {
  for (const id of ["all","home","projects","about","how","contribute","status","protocol","connect",
    "join","account","login","auth","api","news","board","desk","agenda","findings","graveyard","map",
    "baseline","tasks","live","feed","rel","people","leaderboard"]) {
    assert.throws(() => validateProject({ ...template, id }), /reserved/);
  }
  assert.throws(() => validateProject({ ...template, name:"\udbff" }), /plain text/);
  const dir = fixture(t);
  const content = Buffer.from(JSON.stringify(template));
  content[content.indexOf("Hegota")] = 0xff;
  writeFileSync(join(dir, "hegota.json"),content);
  assert.throws(() => loadCatalog(dir), /utf-8/i);
});

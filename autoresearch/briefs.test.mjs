import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkTaskUpdate } from "./check-projects.mjs";
import { briefWarnings, validateNewProject } from "./schema.mjs";
import { loadCatalog } from "./validate.mjs";

const example = loadCatalog(fileURLToPath(new URL("./examples/", import.meta.url))).find(p => p.id === "hegota");
const { brief, ...original } = example.tasks[0];
const { parts, ...unsplit } = brief;
const project = value => ({ ...example, tasks: [{ ...original, brief: value }] });
const legacy = { ...example, tasks: [original] };

test("questions can omit the brief, describe a single investigation or divide the work", () => {
  for (const p of [legacy, project(unsplit), example]) assert.equal(validateNewProject(p), p);
  assert.equal(parts[0].confirm, true);
  assert.equal(parts[1].confirm, undefined);
});

test("brief fields are bounded plain text and cannot contain arbitrary keys", () => {
  for (const key of ["scope", "exclusions", "evidence", "doneWhen"]) {
    const { [key]: removed, ...missing } = brief;
    assert.throws(() => validateNewProject(project(missing)), /brief/);
    for (const value of ["", "a".repeat(451), "<b>line</b>", "one\ntwo", null]) {
      assert.throws(() => validateNewProject(project({ ...brief, [key]: value })), /plain text/);
    }
  }
  for (const value of [null, [], { ...brief, prompt: "extra" }]) {
    assert.throws(() => validateNewProject(project(value)), /brief/);
  }
});

test("subparts are distinct bounded entries with an optional boolean confirmation", () => {
  const [a, b] = parts;
  for (const invalid of [
    null, {}, [], [a], [a, null], [a, { ...b, id: a.id }], [a, { ...b, id: "two words" }],
    [a, { ...b, focus: a.focus.toUpperCase().replaceAll(" ", "   ") }],
    [a, { ...b, focus: "a".repeat(241) }], [a, { ...b, focus: "<br>" }],
    [a, { ...b, confirm: "false" }], [a, { ...b, command: "extra" }],
    Array.from({ length: 9 }, (_, i) => ({ id: "part-" + i, focus: "Investigation " + i })),
  ]) assert.throws(() => validateNewProject(project({ ...brief, parts: invalid })), /brief.parts/);
  validateNewProject(project({ ...brief, parts: [a, { ...b, confirm: false }] }));
});

test("a published brief at the same pin can be introduced but cannot silently change", () => {
  checkTaskUpdate(legacy, example);
  checkTaskUpdate(example, structuredClone(example));
  const amended = project({ ...brief, parts: parts.toReversed() });
  for (const next of [legacy, amended, project({ ...brief, doneWhen: "An unrelated outcome." })]) {
    assert.throws(() => checkTaskUpdate(example, next), /new task ID/);
  }
  amended.tasks[0].id = "new-investigation";
  checkTaskUpdate(example, amended);
});

test("preflight only warns about missing assumptions and limits when there is a brief", () => {
  assert.deepEqual(briefWarnings(undefined), []);
  assert.equal(briefWarnings(brief).length, 2);
  assert.equal(briefWarnings(brief, { assumptions: "Fixed pin" }).length, 1);
  assert.deepEqual(briefWarnings(brief, { assumptions: "Fixed pin", limits: "One test case" }), []);
});

test("a project may nominate a steward but cannot assert verification or claim shared routes", () => {
  validateNewProject({ ...example, steward: "researcher-42" });
  for (const steward of [null, "@example", "", "-invalid", "two--words", "user/", "a".repeat(40)]) {
    assert.throws(() => validateNewProject({ ...example, steward }), /steward/);
  }
  for (const patch of [{ stewardId: 7 }, { lastConfirmed: "2026-01-01" }]) {
    assert.throws(() => validateNewProject({ ...example, ...patch }), /project/);
  }
  for (const id of ["commons", "decisions"]) {
    assert.throws(() => validateNewProject({ ...example, id }), /reserved/);
  }
});

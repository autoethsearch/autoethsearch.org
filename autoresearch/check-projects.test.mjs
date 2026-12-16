import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checkProjects, verifyPin } from "./check-projects.mjs";

const project = {
  schemaVersion: 1, version: 1,
  id: "sample", name: "Sample", summary: "Example project",
  repository: "ethereum/sample", revision: "a".repeat(40), status: "paused",
  tasks: [{ id: "proof", title: "Test", question: "Test?", kind: "proof", points: 8 }],
};

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "ar-pr-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "--quiet");
  const dir = join(cwd, "autoresearch/projects");
  mkdirSync(dir, { recursive: true });
  function tree(...projects) {
    for (const p of projects) writeFileSync(join(dir, p.id + ".json"), JSON.stringify(p));
    git("add", "--force", "--all", "--", ".");
    return git("write-tree");
  }
  const requests = [];
  const request = async (url, options) => {
    requests.push({ url, options });
    const sha = url.match(/compare\/([a-f0-9]+)\.\.\./)[1];
    return Response.json({ status: "identical", base_commit: { sha }, merge_base_commit: { sha } });
  };
  return { cwd, dir, tree, requests, check: (a,b) => checkProjects(a,b,{ cwd, request }) };
}

test("read only candidate git objects and verify new or updated pins, including paused projects", async t => {
  const { tree, check, requests } = fixture(t);
  const empty = tree();
  const added = tree(project);
  const active = { ...project, version: 2, status: "active" };
  const enabled = tree(active);
  const updated = { ...active, version: 3, revision: "b".repeat(40) };
  const moved = tree(updated);
  assert.deepEqual(await check(empty, added), [project]);
  assert.deepEqual(await check(added, enabled), [active]);
  assert.deepEqual(await check(enabled, moved), [updated]);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "https://api.github.com/repos/ethereum/sample/compare/"+project.revision+"...HEAD?per_page=1");
  assert.equal(requests[0].options.redirect, "error");
  assert.equal(requests[0].options.headers.Authorization, undefined);
});

test("reject links, unknown fields, oversized files and code alongside proposals", async t => {
  const { tree, check, dir, cwd } = fixture(t);
  const base = tree(project);
  const path = join(dir, "another.json");
  symlinkSync("sample.json", path);
  await assert.rejects(check(base,tree()), /regular/);
  rmSync(path);
  writeFileSync(path, " ".repeat(65537));
  await assert.rejects(check(base,tree()), /regular/);
  rmSync(path);
  await assert.rejects(check(base,tree({ ...project, callback:"https://example.org" })), /exactly/);
  writeFileSync(join(cwd, "autoresearch/validate.mjs"), "throw new Error('never execute me')");
  const other = tree(project);
  assert.deepEqual(await check(base,other),[]);
  await assert.rejects(check(base,tree({ ...project, status: "active" })), /separately/);
  await assert.rejects(check("-bad",base), /SHAs/);
});

test("project identity and pinned task terms must survive a catalog update", async t => {
  const { tree, check } = fixture(t);
  const empty = tree();
  const base = tree(project);
  await assert.rejects(check(base,empty), /Pause/);
  await assert.rejects(check(base,tree({ ...project, repository:"ethereum/other" })), /repositories/);
  const renamed = { ...project.tasks[0], title:"New work" };
  await assert.rejects(check(base,tree({ ...project, version: 2, tasks:[renamed] })), /new task ID/);
  const appended = { ...project, version: 2, tasks:[...project.tasks,{ ...renamed, id:"new" }] };
  assert.deepEqual(await check(base,tree(appended)),[appended]);
});

test("reject missing commits, wrong repositories and pins outside upstream history", async () => {
  const sha = project.revision;
  await verifyPin(project,async () => Response.json({
    status:"ahead", base_commit:{sha}, merge_base_commit:{sha},
  }));
  for (const response of [
    new Response(null,{status:404}),
    new Response(null,{status:403}),
    Response.json({status:"ahead",base_commit:{sha},merge_base_commit:{sha:"other"}}),
    Response.json({status:"behind",base_commit:{sha},merge_base_commit:{sha}}),
    Response.json({status:"identical",base_commit:{sha:"other"},merge_base_commit:{sha}}),
  ]) await assert.rejects(verifyPin(project,async () => response));
  await assert.rejects(verifyPin({ ...project, repository:"../other" }, () => assert.fail()), /repository/);
});

test("a legacy manifest may gain version 1 once without changing the project", async t => {
  const { tree, check, requests } = fixture(t);
  const old = { ...project };
  delete old.schemaVersion;
  delete old.version;
  const empty = tree();
  const legacy = tree(old);
  const migrated = tree(project);
  await assert.rejects(check(empty,legacy), /schemaVersion/);
  await assert.rejects(check(empty,tree({ ...project, version: 2 })), /version 1/);
  assert.deepEqual(await check(legacy,migrated), [project]);
  await assert.rejects(check(migrated,legacy), /increase version/);
  await assert.rejects(check(legacy,tree({ ...old, status: "active" })), /increase version/);
  const withLink = { ...project, communicationUrl: "https://example.org/" };
  await assert.rejects(check(legacy,tree(withLink)), /increase version/);
  const linked = { ...withLink, version: 2 };
  assert.deepEqual(await check(legacy,tree(linked)), [linked]);
  assert.deepEqual(await check(migrated,tree(linked)), [linked]);
  await assert.rejects(check(tree(linked),migrated), /increase version/);
  await assert.rejects(check(tree(linked),tree({ ...linked, summary: "Changed" })), /increase version/);
  await assert.rejects(check(tree(linked),tree({ ...linked, revision: "c".repeat(40) })), /increase version/);
  assert.equal(requests.length, 0);
});

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { MAIN_PIN_KEYS } from "../../checker/src/pins.ts";
import { draft } from "../ops/draft-synthesis.ts";

const root = mkdtempSync(join(tmpdir(), "synthesis-"));
afterAll(() => rmSync(root, { force:true, recursive:true }));
function write(file:string, text:string) {
  const path = join(root, file);
  mkdirSync(dirname(path), {recursive:true});
  writeFileSync(path, text);
  return path;
}
const upstream = "a".repeat(40);
const git = (...args:string[]) => execFileSync("git", args, {cwd:root,encoding:"utf8"}).trim();
const task = "TASK-000301";
write("baseline/CURRENT", "R2\n");
for (const key of MAIN_PIN_KEYS) write("baseline/R2/PIN-R2-" + key + ".md",
  `---\nid: PIN-R2-${key}\nkey: ${key}\nbaseline: R2\nrepo: ethereum/lean-sphincs\nbranch: main\ncommit: ${upstream}\nspec_commit: ${upstream}\n---\n`);
write("tasks/" + task + ".md", `---\nid: ${task}\ntype: task\nbaseline: R2\n---\n`);
const item = {id:"GRV-000001",path:"graveyard/GRV-000001.md",state:"accepted",reviewers:2,verified:true,split:false};
write(item.path, `---\nid: ${item.id}\ntype: graveyard\nkind: null-result\nsubject: ${task}\nbaseline: R2\n---\nUntrusted text`);
const other = {...item,id:"FND-000001",path:"findings/FND-000001/finding.md",state:"refuted"};
write(other.path, `---\nid: ${other.id}\ntype: finding\ntask: TASK-000302\nbaseline: R2\n---\n`);
git("init","-q");
git("add",".");
git("-c","user.name=Test","-c","user.email=test@example.com","commit","--no-gpg-sign","-qm","fixture");
const revision = git("rev-parse","HEAD");
const topic = {id:task,stage:"synthesize",title:"Untrusted title",evidence:[item]};
const agenda = {revision,baseline:"R2",upstream,topics:[topic]};
const custom = (changes:object) => write("custom.json", JSON.stringify({...agenda,...changes}));

it("pins the task and evidence locally, leaving every judgement blank", () => {
  write("site/dist/agenda/index.json", JSON.stringify(agenda));
  const result = draft(root,task);
  expect(result).toContain("/blob/"+revision+"/"+item.path);
  expect(result).toContain("/tree/"+upstream);
  expect(result).not.toContain("Untrusted");
  expect(result.match(/_TODO_/g)).toHaveLength(6);
  expect(draft(root,task,custom({}))).toBe(result);
});

it("rejects stale inputs, duplicate tasks and unresolved or redirected evidence", () => {
  for (const change of [{revision:upstream},{baseline:"R1"},{upstream:revision},{topics:[topic,topic]},
    {topics:[{...topic,stage:"review"}]}]) expect(() => draft(root,task,custom(change))).toThrow();
  for (const change of [other,{path:"../unsafe"},{split:true},{verified:false},{reviewers:1},{state:"pending"}]) {
    expect(() => draft(root,task,custom({topics:[{...topic,evidence:[{...item,...change}]}]}))).toThrow();
  }
});

// Exercise the real shell control flow with no credentials, git, Bun or GitHub.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const script = resolve(import.meta.dirname, "../ops/propose-baseline.sh");
const stubs = `
git() {
  if [[ $1 == -C ]]; then shift 2; fi
  case "$*" in
    "remote get-url origin") echo https://github.com/autoethsearch/autoethsearch.org.git ;;
    clone*) [[ $9 == */candidate ]] || exit 87; mkdir -p "$9/baseline/R2" "$9/config"
      echo R1 >"$9/baseline/CURRENT"
      echo '{"protocolVersion":"1.2.6"}' >"$9/config/project.json" ;;
    "rev-parse HEAD"|"show -s"*) echo "$base" ;;
    "diff --cached --name-only") seq 65 ;;
    "diff --cached --name-only --diff-filter=M") printf 'README.md\\nbaseline/CURRENT\\n' ;;
    "config --get"*) echo fixture ;;
    ls-remote*|"rev-parse FETCH_HEAD") echo "$remote" ;;
    "rev-parse "*) echo "$tree" ;;
    write-tree) echo checked ;;
    fetch*|verify-commit*|config*|add*|"diff --cached --check") ;;
    *) echo "Unexpected git $*" >&2; exit 88 ;;
  esac
}
bun() {
  if [[ $1 == */advance-baseline.ts ]]; then
    echo R2 >"$2/baseline/CURRENT"
    echo "commit: $sha" >"$2/baseline/R2/PIN-R2-spec.md"
  fi
}
gh() {
  case "$*" in
    "api repos/autoethsearch/autoethsearch.org --jq .id") echo 1494257570 ;;
    *"/commits/main "*) echo "$base" ;;
    *"/git/ref/heads/main "*) echo "$sha" ;;
    *"/pulls?"*) [[ $list != error ]] || return 42; echo "$list" ;;
    *"/pulls/7") echo "$pull" ;;
    *"/check-runs?"*) echo "$runs" ;;
    "api graphql "*) echo "ENQUEUED $*" >&2 ;;

    "pr create "*) [[ $* != *--draft* ]] || exit 91; echo CREATED >&2; echo https://github.com/autoethsearch/autoethsearch.org/pull/7 ;;
    "pr ready -R autoethsearch/autoethsearch.org 7") echo READY >&2 ;;
    *) echo "Unexpected gh $*" >&2; exit 89 ;;
  esac
}
sleep() { :; }
source "$1" "$mode"
`;
const remote = "c".repeat(40);
const draft = {number:7, state:"open", draft:true, base:{ref:"main"},
  head:{repo:{id:1494257570}, ref:"m/upstream-aaaaaaaaaaaa", sha:remote}};
function run(list:object[]|"error", tree = "checked", pull = draft, runs?:object) {
  return spawnSync("bash", ["-c", stubs, "fixture",script], { encoding:"utf8",
    env:{ PATH:"/usr/bin:/bin", sha:"a".repeat(40), base:"b".repeat(40), remote, tree,
      mode:runs ? "--auto" : "--publish", runs:JSON.stringify(runs),
      list:list === "error" ? list : JSON.stringify(list), pull:JSON.stringify(pull) } });
}
it("does not suppress a failed lookup or silently reuse a closed proposal", () => {
  expect(run("error").stderr).toContain("Could not check proposals");
  expect(run([{...draft,state:"closed"}]).stderr).toContain("is closed");
  expect(run([{...draft,draft:false}]).stdout).toContain("Already proposed");
});
it("resumes a verified orphan branch or draft without pushing a second commit", () => {
  for (const list of [[],[draft]]) {
    const r = run(list, "checked", {...draft, draft: list.length > 0});
    expect(r.status,r.stderr).toBe(0);
    expect(r.stderr.includes("READY")).toBe(list.length > 0);
    expect(r.stderr.includes("CREATED")).toBe(!list.length);
  }
});
it("refuses a changed branch tree or a replaced pull request head", () => {
  expect(run([draft],"different").stderr).toContain("differs from the checked candidate");
  const changed = run([draft],"checked",{...draft,head:{...draft.head,sha:"d".repeat(40)}});
  expect(changed.stderr).toContain("changed before");
  expect(changed.status).not.toBe(0);
});
const verified = {...draft, draft:false, commits:1, node_id:"PR_fixture", base:{ref:"main",sha:"b".repeat(40)}};
const green = ["check","infra","sphincs-gate"].map(name => ({
  name, conclusion:"success", app:{id:name === "sphincs-gate" ? 6187302 : 15368},
}));
function auto(checks = green, pull = verified) {
  return run([verified],"checked",pull,{total_count:checks.length,check_runs:checks});
}
it("queues only a regenerated signed head with complete checks from the expected apps", () => {
  const ok = auto();
  expect(ok.status,ok.stderr).toBe(0);
  expect(ok.stderr).toContain("ENQUEUED");
  expect(ok.stderr).toContain("expectedHeadOid:$sha");
  expect(ok.stderr).toContain("sha="+remote);
  const spoof = green.map(check => ({...check,app:{id:99}}));
  expect(auto(spoof).stdout).toContain("Checks pending");
  expect(auto(green.slice(1)).stderr).not.toContain("ENQUEUED");
  const failed = auto(green.map(check => ({...check,conclusion:"failure"})));
  expect(failed.status).not.toBe(0);
  expect(failed.stderr).not.toContain("ENQUEUED");
  const replaced = auto(green,{...verified,head:{...verified.head,sha:"d".repeat(40)}});
  expect(replaced.status).not.toBe(0);
  expect(replaced.stderr).not.toContain("ENQUEUED");
});

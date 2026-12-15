import { expect, it } from "vitest";
import { readBoard } from "../src/lib/capacity.ts";
import { siteRelease } from "../src/lib/protocol-match.ts";
import { joinAvailability } from "../src/lib/join-availability.ts";

const now = Date.parse("2026-12-10T12:00Z");
const release = {version:"1",digest:"fixture",signed:true};
const healthy = {
  generated_at:new Date(now).toISOString(),mode:"normal",pauses:[],
  components:["task-api","leasing"].map(name => ({name,state:"ok"})),
  protocol:{version:"1",sha256:"fixture",minisign_signed:true},
};
const open = {id:"TASK-000001",state:"open",slots:4,active:1,fulfilled:2};
function board(...tasks:(typeof open)[]) {
  return readBoard({schema:"sphincs-board/1",generated_at:healthy.generated_at,tasks},
    0,new Set([open.id]),["open","paused","full"],now);
}
it("counts actual openings separately from tasks without limits and ignores pauses", () => {
  const mixed = board(open,{...open,id:"b",slots:0},{...open,id:"c",state:"paused",slots:100});
  expect(joinAvailability(healthy,mixed,release,now)).toContain("1 free slot on tasks with fixed limits · 1 open task without a slot limit");
  for (const row of [{...open,active:2},{...open,state:"full"},{...open,state:"paused"}]) {
    expect(joinAvailability(healthy,board(row),release,now)).toContain("No open tasks with space");
  }
  expect(joinAvailability(healthy,board({...open,id:"other"}),release,now)).toContain("capacity unavailable");
});
it("withholds openings during service restrictions and release disagreements", () => {
  for (const status of [{...healthy,mode:"restricted"},{...healthy,pauses:["scope"]},
    {...healthy,components:[healthy.components[0],{name:"leasing",state:"paused"}]}]) {
    expect(joinAvailability(status,board(open),release,now)).toContain("restrictions");
  }
  for (const site of [{...release,signed:false},{...release,digest:"different"}]) {
    expect(joinAvailability(healthy,board(open),site,now)).toContain("Protocol match unconfirmed");
  }
});
it("rejects ambiguous, missing and stale service status", () => {
  for (const status of [null,{}, {...healthy,components:[...healthy.components,...healthy.components]},
    {...healthy,generated_at:new Date(now-120001).toISOString()}]) {
    expect(joinAvailability(status,board(open),release,now)).toContain("status unavailable");
  }
});
it("checks the full queue threshold before advertising free slots", () => {
  const check = (open_prs:unknown, open_pr_pause_threshold:unknown) =>
    joinAvailability({...healthy,repo:{open_prs,open_pr_pause_threshold}},board(open),release,now);
  expect(check(199,200)).toContain("1 free slot");
  expect(check(200,undefined)).toContain("1 free slot");
  expect(check(200,200)).toContain("New research paused");
  expect(check(201,200)).toContain("may still receive reviews");
  expect(check(undefined,200)).toContain("status unavailable");
  expect(check(200,0)).toContain("status unavailable");
});

it("distinguishes automatic assignments from standing and scheduled work", () => {
  const standing = {...open,id:"unsolicited-finding",slots:0};
  const onlyNamed = board({...open,state:"full"},standing);
  expect(joinAvailability(healthy,onlyNamed,release,now)).toContain("No open tasks");
  const mixed = board(open,standing)!;
  expect(joinAvailability(healthy,mixed,release,now)).toContain("Up to 1 free slot");
  const check = (assignmentCapacity:unknown) => joinAvailability(healthy,{...mixed,assignmentCapacity},release,now);
  expect(check({free:0,uncapped:0})).toContain("No open tasks");
  expect(check({free:1,uncapped:0})).toContain("Automatic assignment pool · 1 free slot");
  for (const pool of [null,{}, {free:-1,uncapped:0},{free:1.5,uncapped:0},{free:2,uncapped:0},{free:1,uncapped:1}]) {
    expect(check(pool)).toContain("capacity unavailable");
  }
});

it("explains selective and global pauses and never advertises capacity from an older status", () => {
  const check = (scope:unknown) => joinAvailability({...healthy,pauses:[{scope}]},board(open),release,now);
  expect(check("global")).toContain("paused across the service");
  for (const scope of ["task:TASK-000001","kind:area-review"]) {
    expect(check(scope)).toContain("Selected tasks or task types");
    expect(check(scope)).not.toContain("free slot");
  }
  expect(check("other")).not.toContain("Selected tasks");
  expect(joinAvailability(healthy,board(open),release,now,now+1)).toContain("status unavailable");
  expect(joinAvailability(healthy,board(open),release,now+120000)).toContain("status unavailable");
});

it("explains why new tasks are on hold without echoing unknown service messages", () => {
  const check = (reason:string) => joinAvailability({...healthy,components:[
    healthy.components[0],{name:"leasing",state:"paused",reason},
  ]},board(open),release,now);
  expect(check("baseline-does-not-match-upstream-main")).toContain("catches up");
  for (const reason of ["upstream-main-unverified","upstream-baseline-unverified"]) {
    expect(check(reason)).toContain("verify the latest leanSPHINCS code");
  }
  expect(check("untrusted")).toContain("Service restrictions");
});

it("requires the same owner approval, PR, digest and version on the site and API", () => {
  const sha256 = "d".repeat(64);
  const proof = { pr: 123, approver_id: 84518844, version: "1.2.7", sha256 };
  const site = siteRelease({version: proof.version, digest: sha256, signed: "false", githubPr: String(proof.pr)});
  const api = {version: site.version, sha256, minisign_signed: false, github_release: proof};
  const check = (status: unknown, build = site) => joinAvailability({...healthy, protocol: status},board(open),build,now);
  expect(check(api)).toContain("1 free slot");
  expect(check(api,siteRelease({version:proof.version,digest:sha256,signed:"false"}))).toContain("Protocol match unconfirmed");
  for (const change of [
    {pr: 124}, {pr: "123"}, {approver_id: 1}, {approver_id: "84518844"}, {version: "1.2.8"},
    {sha256: "f".repeat(64)}, {extra: "field"},
  ]) {
    expect(check({...api, github_release: {...proof,...change}})).toContain("Protocol match unconfirmed");
  }
  for (const change of [
    {version: "1.2.8"}, {sha256: "f".repeat(64)}, {github_release: null}, {github_release: undefined},
    {minisign_signed: undefined}, {minisign_signed: true}, {minisign_signed: true, github_release: null},
  ]) {
    expect(check({...api,...change})).toContain("Protocol match unconfirmed");
  }
  expect(check(api,{...site, signed:true})).toContain("Protocol match unconfirmed");
  expect(check({...api,github_release:{...proof,pr:0}},{...site,githubPr:0})).toContain("Protocol match unconfirmed");
  expect(joinAvailability({...healthy,protocol:api}, board(open), {...release, version:site.version, digest:sha256}, now))
    .toContain("Protocol match unconfirmed");
});

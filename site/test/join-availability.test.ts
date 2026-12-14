import { expect, it } from "vitest";
import { readBoard } from "../src/lib/capacity.ts";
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

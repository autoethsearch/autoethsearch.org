import { expect, it } from "vitest";
import { capacity, capacityDetails, readBoard } from "../src/lib/capacity.ts";
import { actionLabel, pullLink, runMode, runStats } from "../src/lib/run-reports.ts";

const task = { id:"TASK-1", state:"open", slots:5, active:1, fulfilled:2 } as const;

it("counts places on open tasks by track, separately from tasks without limits", () => {
  const { total, byTrack, peak } = capacity([
    task, { ...task, id:"new", slots:10 }, { ...task, id:"freeform", slots:0 },
    { ...task, id:"old", state:"done" }, { ...task, id:"waiting", state:"paused" },
  ], new Map([["TASK-1","engineering"]]));
  expect(total).toEqual({ fixed:15, free:9, tasks:2, uncapped:1 });
  expect(peak).toBe(10);
  expect(byTrack.get("engineering")?.free).toBe(2);
  expect(byTrack.get("unclassified")?.free).toBe(7);
});

it("compares actual task limits to policy without counting full, uncapped or paused work as free", () => {
  const full = { ...task, slots:3 };
  const skipped = [{ ...task, state:"paused" as const }, { ...full, state:"full" as const }, { ...task, slots:0 }];
  expect(capacityDetails(skipped,100)).toBeNull();
  const mixed = capacityDetails([full,task,...skipped],100)!;
  expect(mixed.summary).toContain("3–5 slots per task. 1 of 2 tasks have space");
  expect(mixed.warning).toContain("100 slots per task. 2 tasks differ");
  expect(capacityDetails([full],3)).toEqual({summary:"Fixed limits · 3 slots per task. This task is full.",warning:""});
  for (const limit of [undefined, null, 0, -1, 101, 2.5, "100"]) {
    expect(capacityDetails([task],limit)?.warning).toBe("");
  }
  expect(capacityDetails([],100)).toBeNull();
  expect(capacityDetails([{...task, slots:1, active:0, fulfilled:0}],1)).toEqual({
    summary:"Fixed limits · 1 slot per task. This task has space.", warning:"",
  });
});

it("keeps the previous complete board on invalid, partial, reordered or stale readings", () => {
  const now = Date.parse("2026-12-10T12:01Z");
  const board = { schema:"sphincs-board/1", generated_at:new Date(now).toISOString(), tasks:[task] };
  const read = (input: unknown) => readBoard(input, now - 5000, new Set([task.id]), ["open"], now);
  expect(read(board)?.at).toBe(now);
  for (const tasks of [[], [task,task], [{...task,id:"new"}], [{...task,state:"unknown"}],
    [{...task,slots:1.2}], [{...task,active:-1}], [{...task,fulfilled:"0"}], [task, null]]) {
    expect(read({...board,tasks})).toBeNull();
  }
  expect(read({...board,schema:"other"})).toBeNull();
  for (const offset of [-6000, 61000]) expect(read({...board,generated_at:new Date(now+offset).toISOString()})).toBeNull();
  expect(readBoard(board, 0, new Set(), ["open"], now + 121000)).toBeNull();
});

const old = { id:"run", at:"", inputs:{}, actions:[], dropped:[], prs:[], spend_usd:0 };
const dry = { ...old, dry_run:true };
const live = { ...old, dry_run:false };

it("keeps a missing mode and outcome distinct from completed work", () => {
  expect(runStats([old,dry,live])).toEqual({dry:1,live:1,unknown:1});
  expect(runMode(old)).toBe("Mode unreported");
  expect(actionLabel(old,{ type:"pr" })).toBe("Outcome unreported");
  expect(actionLabel(dry,{ type:"pr",status:"done" })).toBe("Planned");
  expect(actionLabel(live,{ type:"pr",status:"done" })).toBe("Completed");
  expect(actionLabel(live,{ type:"pr",status:"failed" })).toBe("Failed");
});

it("links only concrete pull numbers from this repository and excludes plans", () => {
  const repo = "autoethsearch/autoethsearch.org";
  const url = "https://github.com/" + repo + "/pull/55";
  expect(pullLink(old,url,repo)).toBe(url);
  expect(pullLink(live,"#55",repo)).toBe(url);
  expect(pullLink(dry,url,repo)).toBeNull();
  for (const item of ["planned:branch", "55", "#0", "#55/path", url+"?test", url.replace(repo,"other/repo")]) {
    expect(pullLink(live,item,repo)).toBeNull();
  }
});

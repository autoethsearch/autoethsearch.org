import { expect, it } from "vitest";
import { capacity, readBoard } from "../src/lib/capacity.ts";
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
  const repo = "leansphincs/sphincs.review";
  const url = "https://github.com/" + repo + "/pull/55";
  expect(pullLink(old,url,repo)).toBe(url);
  expect(pullLink(live,"#55",repo)).toBe(url);
  expect(pullLink(dry,url,repo)).toBeNull();
  for (const item of ["planned:branch", "55", "#0", "#55/path", url+"?test", url.replace(repo,"other/repo")]) {
    expect(pullLink(live,item,repo)).toBeNull();
  }
});

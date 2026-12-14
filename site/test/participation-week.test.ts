import { expect, it } from "vitest";
import { participationWeek } from "../src/lib/participation-week.ts";

const through = "2026-03-01T04:30:00Z";
const lease = { id: "LSE-01", holder: 20, issued_at: through, state: "active", task: "TASK-01" } as const;

it("counts the current partial UTC day and the preceding six dates, once per assignment", () => {
  const week = participationWeek([
    { ...lease, id: "before", issued_at: "2026-02-22T23:59:59Z" },
    { ...lease, id: "first", issued_at: "2026-02-23T00:00:00Z", state: "fulfilled" },
    { ...lease, id: "later", issued_at: "2026-03-01T04:30:01Z" },
    { ...lease, id: "invalid", issued_at: "invalid" },
    { ...lease, id: "other", issued_at: "2026-02-28T23:59:59Z", holder: 30, task: "TASK-02", state: "released" },
    lease, lease,
  ], through)!;
  expect(week.dates[0]).toBe("2026-02-23");
  expect(week.dates[6]).toBe("2026-03-01");
  expect(week.days).toEqual([1,0,0,0,0,1,1]);
  expect(week.byPerson.get(20)?.days).toEqual([1,0,0,0,0,0,1]);
  expect(week.byPerson.get(20)?.starts.map(l => l.id)).toEqual(["LSE-01","first"]);
  expect(week.latest.map(l => l.id)).toEqual(["LSE-01","other"]);
  expect(week).toMatchObject({ starts:3, tasks:2, fulfilled:1 });
});

it("distinguishes missing data, an empty week and a hundred participants on one task", () => {
  expect(participationWeek([lease], "")).toBeNull();
  expect(participationWeek([], through)?.starts).toBe(0);
  const batch = Array.from({length:100}, (_,i) => ({...lease, id:"LSE-" + i, holder: i+1}));
  const week = participationWeek(batch, through)!;
  expect(week.byPerson.size).toBe(100);
  expect(week.latest).toHaveLength(100);
  expect(week.tasks).toBe(1);
  expect(week.days[6]).toBe(100);
});

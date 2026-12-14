import { expect, it } from "vitest";
import { range, periodUrl } from "../src/lib/period.ts";
import { followStarts, participationWeek } from "../src/lib/participation-week.ts";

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
  expect(week.blocks).toHaveLength(42);
  expect(week.blocks.flatMap(b=>b.starts.map(l=>l.id))).toEqual(["first","other","LSE-01"]);
  expect(week.blocks.filter(b=>b.future)).toHaveLength(4);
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
  expect(week.blocks[37]!.starts).toHaveLength(100);
  expect(week.blocks[37]!.people.size).toBe(100);
});

it("orders each period by instant, counts accounts separately and clips the partial interval", () => {
  const block = participationWeek([
    { ...lease,id:"older",issued_at:"2026-03-01T04:00Z" },
    { ...lease,id:"outside",issued_at:"2026-03-01T03:59:59Z" },
    lease, { ...lease,id:"second",holder:30,issued_at:"2026-03-01T06:15+02:00" },
  ],through)!.blocks[37]!;
  expect(block.starts.map(l=>l.id)).toEqual(["LSE-01","second","older"]);
  expect(block.people.size).toBe(2);
  expect(range(block.at,through)).toBe("1 Mar · 04:00–04:30 UTC");
  expect(range("2026-02-28T20:00:00Z",through)).toBe("28 Feb · 20:00–24:00 UTC");
  expect(periodUrl(block.at,2)).toBe("/fleet/starts/2026-03-01T04-2/");
});

it("links each start to its actual page even for tied times and a partial last page", () => {
  const starts = Array.from({length:101},(_,i) => ({...lease,id:"LSE-" + String(i).padStart(6,"0")}));
  const week = participationWeek([...starts,starts[0]!],through)!;
  expect(week.startLinks.size).toBe(101);
  for (const [id,page] of [["000100",1],["000051",1],["000050",2],["000000",3]]) {
    expect(week.startLinks.get("LSE-"+id)).toBe("/fleet/starts/2026-03-01T04-"+page+"/#start-LSE-"+id);
  }
});

it("only previews the latest linked start for a matching, unambiguous account", () => {
  const account = {id:20, login:"Alice"};
  const start = {...lease, holder_login:"ALICE", expires_at:through, hard_deadline:through};
  const earlier = {...start, id:"LSE-00", issued_at:"2026-03-01T04:20:00Z"};
  const week = participationWeek([earlier,start], through);
  const now = Date.parse(through);
  expect(followStarts(week,[account],now)).toEqual([
    ["alice",["/fleet/starts/2026-03-01T04-1/#start-LSE-01",now,"TASK-01","deadline passed"]],
  ]);
  expect(followStarts(null,[account],now)).toEqual([]);
  expect(followStarts(week,[{id:20,login:"New"}],now)).toEqual([]);
  expect(followStarts(week,[account,{id:21,login:"alice"}],now)).toEqual([]);
  expect(followStarts(week,[{id:21,login:"alice"}],now)).toEqual([]);
});

it("limits the fleet preview to the newest thousand public starts from distinct accounts", () => {
  const starts = Array.from({length:1001},(_,i) => ({
    ...lease, id:"LSE-"+String(i).padStart(6,"0"), holder:i+1, holder_login:"helper-"+i,
    state:"fulfilled" as const, expires_at:through, hard_deadline:through,
  }));
  const people = starts.map(l => ({id:l.holder,login:l.holder_login}));
  const preview = new Map(followStarts(participationWeek(starts, through), people, Date.parse(through)));
  expect(preview.size).toBe(1000);
  expect(preview.has("helper-0")).toBe(false);
  expect(preview.get("helper-1")?.[0]).toBe("/fleet/starts/2026-03-01T04-20/#start-LSE-000001");
  expect(preview.get("helper-1000")?.[3]).toBe("fulfilled");
});

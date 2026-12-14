import {expect, it} from "vitest";
import {accountTopics, mappedWeek, topicMapUrl} from "../src/lib/map-week.ts";
import {participationWeek} from "../src/lib/participation-week.ts";

it("counts mapped starts and distinct accounts by UTC day with one preview per topic", () => {
  const starts = Array.from({length:10000},(_,i) => ({
    id:"a"+i,holder:i%100,task:"a",issued_at:"2026-03-01T10:00Z",state:"released" as const,
  }));
  const first = starts[0]!;
  const week = participationWeek([...starts,first,
    {...first,id:"later",issued_at:"2026-03-01T17:00Z"},
    {...first,id:"another",task:"b"},
    {...first,id:"prior",issued_at:"2026-03-01T00:30+02:00"},
    {...first,id:"unrelated",task:"c",holder:101},
    {...first,id:"future",issued_at:"2026-03-02T10:00Z"},
  ],"2026-03-01T17:15Z")!;
  const history = mappedWeek(week,["b","a"]);
  expect(history.accounts).toBe(100);
  expect(history.count).toBe(10003);
  expect(history.days[5]).toMatchObject({date:"2026-02-28",count:1,accounts:1});
  expect(history.days[6]).toMatchObject({count:10002,accounts:100,topics:[
    {index:1,count:10001,accounts:100,latest:{id:"later"}},
    {index:0,count:1,accounts:1,latest:{id:"another"}},
  ]});
  const roster = history.days[6]!.topics[0]!.roster;
  expect(roster).toHaveLength(100);
  expect(roster[0]).toMatchObject({latest:{id:"later",holder:0},count:101});
  expect(roster.reduce((n,r)=>n+r.count,0)).toBe(10001);
  expect(mappedWeek(week,[]).count).toBe(0);
});

it("links each profile to its own page across UTC dates and repeated assignments", () => {
  const starts = Array.from({length:101},(_,i)=>({
    id:"LSE-"+(1000+i), holder:i+1, task:"TASK-000101", state:"expired" as const,
    issued_at:new Date(Date.parse("2026-03-01T10:00Z")-i*60000).toISOString(),
  }));
  const first = starts[0]!;
  const week = participationWeek([...starts,
    {...first,id:"again",issued_at:"2026-03-01T07:00Z"},
    {...first,id:"previous",issued_at:"2026-03-01T00:30+02:00"},
    {...first,id:"other",task:"TASK-000102"},
    {...first,id:"outside",task:"TASK-000999",holder:500},
  ],"2026-03-01T11:00Z")!;
  const index = accountTopics(mappedWeek(week,["TASK-000101","TASK-000102"]));
  expect(index.size).toBe(101);
  expect(index.get(1)?.size).toBe(2);
  const row = index.get(1)!.get(0)!;
  expect(row.total).toBe(3);
  expect(row.days.get("2026-02-28")?.count).toBe(1);
  expect(row.days.get("2026-03-01")?.count).toBe(2);
  expect(topicMapUrl(row.latestDate,row.task)).toBe("/fleet/?focus=TASK-000101&day=2026-03-01#map");
  for (const [id,page] of [[1,1],[50,1],[51,2],[100,2],[101,3]] as const) {
    expect(index.get(id)?.get(0)?.days.get("2026-03-01")?.href)
      .toBe("/fleet/topics/2026-03-01-TASK-000101-"+page+"/#account-u"+id);
  }
  expect(accountTopics(null).size).toBe(0);
});

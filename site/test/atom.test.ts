import { expect, it, vi } from "vitest";
import type { ActivityItem } from "../src/lib/data.ts";
import { atomFeed } from "../src/lib/atom.ts";
import { findingActivity } from "../src/lib/review-basis.ts";
import type { FindingRow } from "../src/lib/data.ts";

vi.mock("../src/lib/data.ts", () => ({
  hrefFor:(id:string) => "/findings/" + id + "/",
  snapshotTime:"2026-12-10",
}));

const item:ActivityItem = {
  eventId:"record-FND-000099",at:"2026-12-01",actor:"Alice",actorId:1,action:"finding recorded",
  object:"FND-000099",objectType:"findings",negative:false,
};
const feed = (items:ActivityItem[]) => atomFeed("Activity","/activity.xml",items).text();
const ids = (xml:string) => [...xml.matchAll(/<entry>\s*<id>([^<]+)<\/id>/g)].map(m=>m[1]);

it("keeps a record's identity across verdicts and puts a later update inside the feed limit", async () => {
  const others = Array.from({length:205},(_,i) => ({...item,eventId:"audit-"+i,at:"2026-12-02"}));
  const original = await feed([others[0]!,item]);
  const next = await feed([...others,{...item,updated:"2026-12-04",anchor:"quorum-h",detail:"A & B <test>"}]);
  expect(ids(next)).toHaveLength(200);
  expect(new Set(ids(next)).size).toBe(200);
  expect(ids(next)[0]).toBe(ids(original)[1]);
  expect(next).toContain("<published>2026-12-01T00:00:00.000Z</published>");
  expect(next).toContain("<updated>2026-12-04T00:00:00.000Z</updated>");
  expect(next).toContain("/findings/FND-000099/#quorum-h");
  expect(next).toContain("A &amp; B &lt;test&gt;");
});

it("attributes overturned results to counted reviews and withholds uncertain outcomes", () => {
  const f = {
    created:item.at,state:"refuted",outcome:{
      designation:{at:"2026-12-02",applied:false,overturned:true},
      reviews:[{reviewer:1,counted:true,created:"2026-12-05"},{reviewer:2,counted:false,created:"2026-12-06"}],
      support:0,refute:1,duplicate:{},
    },
  } as unknown as FindingRow;
  const now = Date.parse("2026-12-10");
  const row = findingActivity(f,now,"2027-01-01");
  expect(row.updated).toBe("2026-12-05T00:00:00.000Z");
  expect(row.detail).toContain("Counted reviews overturned the automatic verdict");
  expect(row.detail).toContain("1 refuting");
  expect(row.anchor).toBe("quorum-h");
  expect(findingActivity({...f,uncertainReviewLink:true},now)).toMatchObject({detail:"Incomplete review links",anchor:undefined});
  expect(findingActivity({...f,reviewUnavailable:true},now).detail).toBe("Review tally unavailable");
});

it("credits all record authors in one entry", async () => {
  const xml = await feed([{...item,coauthors:[{id:2,name:"Bob"},{id:3,name:"Carol"}]}]);
  expect(ids(xml)).toHaveLength(1);
  expect([...xml.matchAll(/<author><name>([^<]+)<\/name><\/author>/g)].map(m=>m[1])).toEqual(["Alice","Bob","Carol"]);
});

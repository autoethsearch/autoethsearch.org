import { expect, it } from "vitest";
import type { ActivityItem, FindingRow, SiteDesignation } from "../src/lib/data.ts";
import { reviewEvents, reviewSubscriptions, reviewTimeline, reviewUpdates } from "../src/lib/review-events.ts";

const now = new Date("2026-12-10T12:00Z");
const subject = "FND-000099";
function fixture() {
  const review = (id:string,round:number) => ({data:{id,subject,created:"2026-12-02",updated:"2026-12-03",review_round:round}});
  return {
    id:subject,source:"repo",state:"in-review",authors:[7,8,7],
    bundle:{reviews:[review("REV-1",1),review("REV-2",2),review("REV-3",2)],decisions:[]},
    outcome:{review_round:2,reviews:[{id:"REV-2",counted:false},{id:"REV-3",counted:true}]},
  } as unknown as FindingRow;
}

it("labels prior rounds, excluded reviews and incomplete data without inferring votes", () => {
  const f = fixture();
  const events = reviewEvents([f],14,now);
  expect(events.get("REV-1")?.detail).toContain("Earlier round");
  expect(events.get("REV-2")?.detail).toContain("Not counted");
  expect(events.get("REV-3")).toMatchObject({subject,anchor:"REV-3",updated:"2026-12-03"});
  expect(events.get("REV-3")?.detail).toContain("Counted this round");
  f.uncertainReviewLink = true;
  expect(reviewEvents([f],14,now).get("REV-3")?.detail).toContain("Incomplete review links");
});

it("keeps subscribers separate from reviewers and excludes other claims, future records and intake", () => {
  const f = fixture();
  const record = (object:string,actorId:number) => ({
    eventId:"record-"+object,actorId,at:"2026-12-02",object,subject,
  } as ActivityItem);
  const items = [record(subject,7),record("REV-1",9),{...record("REV-2",10),subject:"FND-000098"},
    {...record("REV-3",11),at:"2026-12-11"},record("REV-4",7)];
  const {bySubject,byFinder} = reviewSubscriptions([f],items,now.getTime());
  expect(bySubject.get(subject)).toEqual(items.slice(0,2));
  expect(byFinder.get(7)).toEqual(items.slice(0,2));
  expect(byFinder.get(8)).toEqual(items.slice(0,2));
  expect(byFinder.has(9)).toBe(false);
  for (const hidden of [{...f,source:"intake" as const},{...f,state:"redacted" as const}]) {
    expect(reviewSubscriptions([hidden],items,now.getTime()).byFinder.size).toBe(0);
  }
  f.bundle!.decisions.push({data:{kind:"redaction"}} as NonNullable<FindingRow["bundle"]>["decisions"][number]);
  expect(reviewSubscriptions([f],items,now.getTime()).bySubject.size).toBe(0);
});

it("groups same-day reviews, matches feed labels and separates confirmation from votes", () => {
  const f = fixture();
  f.created = "2026-12-01";
  const model = {object:subject,kind:"finding",verdict:"valid",at:"2026-12-04T23:10:00-03:00",
    status:"confirmed",confirmed_at:"2026-12-06",prover_verification:null} as SiteDesignation;
  const groups = reviewTimeline(f,model,14,now);
  expect(groups.map(([date])=>date)).toEqual(["2026-12-06","2026-12-05","2026-12-02","2026-12-01"]);
  expect(groups[0]![1][0]).toMatchObject({label:"Maintainer confirmed automatic review",note:"No additional vote"});
  expect(groups[1]![1][0]).toMatchObject({anchor:"auto-h-"+subject,note:"Now confirmed · No reviewer vote"});
  const feed = reviewEvents([f],14,now);
  const votes = groups[2]![1];
  expect(votes.map(v=>v.note)).toEqual(["Earlier round","Not counted","Counted this round"]);
  for (const v of votes) expect(feed.get(v.anchor)?.detail).toContain(v.note);
  f.uncertainReviewLink = true;
  expect(reviewTimeline(f,model,14,now)[2]![1].every(v=>v.note==="Incomplete review links")).toBe(true);
});

it("limits the history to the public finding, current decision and dated records through publication", () => {
  const f = fixture();
  f.state = "accepted";
  f.outcome!.decided_by = "DEC-2";
  const decision = (id:string,created:string) => ({data:{id,subject,created,outcome:"accepted"}} as
    NonNullable<FindingRow["bundle"]>["decisions"][number]);
  f.bundle!.decisions.push(decision("DEC-1","2026-12-03"),decision("DEC-2","2026-12-04"),
    decision("DEC-3","2026-12-11"),decision("DEC-4","invalid"));
  f.bundle!.reviews[0]!.data.subject = "FND-000001";
  const model = {object:"FND-000001",kind:"finding",at:"2026-12-05"} as SiteDesignation;
  const read = () => reviewTimeline(f,model,14,now).flatMap(([,items])=>items);
  expect(read().map(e=>e.anchor)).toEqual(["DEC-2","DEC-1","REV-2","REV-3"]);
  expect(read().map(e=>e.note).slice(0,2)).toEqual(["Sets the current outcome","Decision history"]);
  f.source="intake";
  expect(read()).toEqual([]);
  f.source="repo";
  f.bundle!.decisions[0]!.data.kind="redaction";
  expect(read()).toEqual([]);
});

it("shares dated automatic milestones with coauthors without crediting any participant", () => {
  const f = fixture();
  const record = {eventId:"record-"+subject,object:subject,at:"2026-12-01",actorId:7} as ActivityItem;
  const model = {object:subject,kind:"finding",verdict:"valid",at:"2026-12-02",effect:"provisional",
    status:"provisional",reasoning:"untrusted text",confirmed_by:"private marker"} as SiteDesignation;
  const read = () => reviewSubscriptions([f],[record],now.getTime(),new Map([[subject,model]]));
  const first = read().bySubject.get(subject)![1]!;
  expect(first).toMatchObject({actorId:null,anchor:"auto-h-"+subject,object:subject});
  expect(first.detail).toContain("Now provisional · No reviewer vote");
  model.status = "confirmed";
  model.confirmed_at = "2026-12-04";
  model.prover_verification = {at:"2026-12-03",evidence:"untrusted evidence"};
  const {bySubject,byFinder} = read();
  const items = bySubject.get(subject)!;
  expect(items).toHaveLength(4);
  expect(new Set(items.map(i=>i.eventId)).size).toBe(4);
  expect(items[1]).toMatchObject({eventId:first.eventId,at:first.at,updated:"2026-12-04T00:00:00.000Z"});
  expect(items[2]?.detail).toContain("Maintainer confirmed");
  expect(items[3]?.detail).toContain("Prover verification");
  expect(byFinder.get(7)).toEqual(items);
  expect(byFinder.get(8)).toEqual(items);
  expect(JSON.stringify(items)).not.toMatch(/untrusted|private marker/);
  model.confirmed_at = "2026-12-11";
  expect(read().bySubject.get(subject)).toHaveLength(3);
  expect(read().bySubject.get(subject)![1]?.detail).toContain("timing unconfirmed");
  model.confirmed_at = "2026-12-04";
  model.at = "2026-12-05";
  expect(read().bySubject.get(subject)).toHaveLength(2);
  expect(read().bySubject.get(subject)![1]?.eventId).not.toBe(first.eventId);
  model.at = "2026-12-11";
  expect(read().bySubject.get(subject)).toEqual([record]);
  model.at = "2026-12-02";
  f.state = "redacted";
  expect(read().bySubject.size).toBe(0);
  expect(read().byFinder.size).toBe(0);
});

it("puts a changed older finding first without changing the original log or attribution", () => {
  const review = {at:"2026-12-03",actor:"reviewer",object:"REV-1",subject} as ActivityItem;
  const claim = {at:"2026-12-01",updated:"2026-12-04",actor:"finder",object:subject,detail:"Current state · accepted"} as ActivityItem;
  const same = {...review,object:"REV-2",updated:review.at};
  const items = [review,claim,same];
  const sorted = reviewUpdates(items);
  expect(sorted.map(i => i.object)).toEqual([subject,"REV-1","REV-2"]);
  expect(sorted[0]).toMatchObject({at:"2026-12-04",actor:"finder",detail:"Recorded 2026-12-01 · Current state · accepted"});
  expect(sorted[1]).toEqual(review);
  expect(sorted[2]).toEqual(same);
  expect(items[1]).toMatchObject({at:"2026-12-01",detail:"Current state · accepted"});
});

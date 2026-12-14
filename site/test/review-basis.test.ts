import { expect, it } from "vitest";
import type { FindingRow, SiteDesignation } from "../src/lib/data.ts";
import { openModelReviews, reviewCoverage, pendingReviews, acceptanceChecks, reviewGap, reviewGroups, automaticWindow, severitySupport, standardSupport, automaticState, reviewBasis, reviewerCount, voteSummary } from "../src/lib/review-basis.ts";

function record(decision?: string, applied = true, confirmed = false) {
  return {
    id: "FND-000099", state: "accepted",
    bundle: { decisions: decision ? [{ data: { id: "DEC-000009", outcome: decision } }] : [] },
    outcome: {
      decided_by: decision && "DEC-000009", designation: { applied, confirmed },
      reviews: [{ reviewer: 3, counted: true }, { reviewer: 3, counted: true }, { reviewer: 7, counted: false }],
    },
  } as unknown as FindingRow;
}

it("attributes the result to the current decision, even if a model previously applied", () => {
  expect(reviewBasis(record("accepted"))).toMatchObject({ source: "maintainer", anchor: "DEC-000009" });
  expect(reviewBasis(record("reopened"))).toMatchObject({ source: "automatic", anchor: "auto-h-FND-000099" });
  expect(reviewBasis(record(undefined, true, true))?.label).toContain("confirmed by a maintainer");
  expect(reviewBasis(record(undefined, false))?.source).toBe("reviews");
  expect(reviewBasis({ ...record(), state: "withdrawn" })).toBeNull();
  expect(reviewerCount(record())).toBe(1);
});

it("keeps automatic acceptance with no counted votes distinct from a review decision", () => {
  const f = record();
  f.outcome!.reviews = [];
  expect(reviewerCount(f)).toBe(0);
  expect(reviewBasis(f)?.label).toBe("Automatic review");
});

it("separates advice, requests for evidence, pending confirmation and overturned verdicts", () => {
  const d = { verdict: "valid", kind: "finding", effect: "decides", status: "decided" } as SiteDesignation;
  expect(automaticState(d, true)).toBe("overturned");
  expect(automaticState({ ...d, verdict: "needs-info" })).toBe("needs information");
  expect(automaticState({ ...d, verdict: "duplicate", duplicate_of: null })).toBe("needs information");
  const proof = { ...d, proof_related: true };
  expect(automaticState(proof)).toBe("advisory");
  const verified = { ...proof, prover_verification: { by: "fixture" } };
  expect(automaticState(verified)).toBe("decided");
  expect(automaticState({ ...verified, effect: "provisional", status: "provisional" })).toBe("provisional");
  expect(automaticState({ ...verified, effect: "provisional", status: "confirmed" })).toBe("confirmed");
});

it("reports competing votes separately from the decision and skips excluded reviewers", () => {
  const f = record("accepted");
  Object.assign(f.outcome!, {
    support:1, refute:1, duplicate:{"FND-000022":1,"FND-000023":1},
    reviews:[{reviewer:3,counted:true},{reviewer:4,counted:true},{reviewer:5,counted:true},
      {reviewer:6,counted:true},{reviewer:7,counted:false}],
  });
  expect(voteSummary(f)).toEqual({count:4, filters:["support","refute","duplicate","split","mixed","targets","opposed"],
    label:"1 supporting · 1 refuting · 2 duplicate across 2 targets"});
  expect(reviewBasis(f)?.source).toBe("maintainer");
});

it("distinguishes a model decision without votes from intake and missing review data", () => {
  const f = record();
  Object.assign(f.outcome!,{support:0, refute:0, duplicate:{}, reviews:[{reviewer:7,counted:false}]});
  expect(voteSummary(f)).toEqual({count:0, filters:["none"], label:"No counted votes"});
  expect(reviewBasis(f)?.source).toBe("automatic");
  expect(voteSummary({...f, reviewUnavailable:true})).toBeNull();
  expect(voteSummary({...f, source:"intake", outcome:undefined})).toBeNull();
});

it("reports support at the verified severity separately from lower and excluded votes", () => {
  const f = record("accepted");
  f.verified = "high";
  Object.assign(f.outcome!,{support:2, refute:1, duplicate:{}, reviews:[
    {reviewer:3,counted:true,verdict:"valid",level:"medium"},
    {reviewer:4,counted:true,verdict:"valid-narrower"},
    {reviewer:5,counted:false,verdict:"valid",level:"high"},
    {reviewer:6,counted:true,verdict:"invalid",level:"critical"},
  ]});
  expect(severitySupport(f)?.count).toBe(0);
  expect(voteSummary(f)?.filters).toEqual(["support","refute","split","mixed","opposed","below"]);
  expect(severitySupport({...f,verified:"medium"})?.count).toBe(1);
  expect(severitySupport({...f,verified:"informational"})?.count).toBe(2);
  expect(severitySupport({...f,reviewUnavailable:true})).toBeNull();
  expect(severitySupport({...f,state:"withdrawn"})).toBeNull();
  f.outcome!.reviews[1]!.level = "critical";
  expect(severitySupport(f)?.count).toBe(1);
  expect(voteSummary(f)?.filters).not.toContain("below");
});

it("uses the inclusive UTC cutoff for a current model decision even after confirmation", () => {
  const f = record(undefined,true,true);
  f.outcome!.designation!.at = "2026-12-20T13:42:00Z";
  Object.assign(f.outcome!,{reviews:[
    {id:"on",created:"2027-01-03T22:00:00Z",counted:true},
    {id:"after",created:"2027-01-04",counted:true},
    {id:"excluded",created:"2027-01-05",counted:false},
  ]});
  const end = new Date("2027-01-03T23:59:59Z");
  expect(automaticWindow(f,14,end)).toMatchObject({cutoff:"2027-01-03",past:false,later:["after"]});
  expect(automaticWindow(f,14,new Date("2027-01-04"))).toMatchObject({
    past:true,timing:"Round totals include 1 review after the cutoff",
  });
  expect(automaticWindow(f,1,end)?.cutoff).toBe("2026-12-21");
  expect(automaticWindow(f,14,new Date("2026-12-19"))).toBeNull();
  expect(automaticWindow(f,-1,end)).toBeNull();
  expect(automaticWindow({...f,reviewUnavailable:true},14,end)).toBeNull();
  f.outcome!.designation!.applied = false;
  expect(automaticWindow(f,14,end)).toBeNull();
  f.outcome!.designation!.applied = true;
  f.outcome!.designation!.at = "invalid";
  expect(automaticWindow(f,14,end)).toBeNull();
});

it("keeps incomplete outcomes visible without counting them in decision totals", () => {
  const accepted = { ...record(), source: "repo" as const };
  const missing = { ...accepted, uncertainReviewLink: true };
  const failed = { ...accepted, state: "in-review" as const, reviewUnavailable: true };
  const intake = { ...accepted, source: "intake" as const, state: "intake" as const };
  const groups = reviewGroups([accepted, missing, failed, intake]);
  expect(groups.merged).toEqual([accepted, missing, failed]);
  expect(groups.assessed).toEqual([accepted]);
  expect(groups.incomplete.map(reviewGap)).toEqual(["Incomplete review links", "Review tally unavailable"]);
  expect(missing.state).toBe("accepted");
});

it("compares the current round with the checker threshold independently of who decided", () => {
  const f = record("accepted");
  f.verified = "high";
  f.claimed = "critical";
  Object.assign(f.outcome!, {
    quorum_needed: 2, badge_needed: true, badge_met: false,
    support: 3, refute: 0, duplicate: {},
    reviews: [
      { reviewer: 3, counted: true, verdict: "valid", level: "high" },
      { reviewer: 4, counted: true, verdict: "valid-narrower", level: "critical" },
      { reviewer: 5, counted: true, verdict: "valid", level: "medium", human_badge: true },
      { reviewer: 6, counted: false, verdict: "valid", level: "critical" },
    ],
  });
  expect(standardSupport(f)).toMatchObject({count:2, required:2, short:true, expert:"Required expert support missing"});
  expect(voteSummary(f)?.filters).toEqual(["support","shortfall"]);
  f.outcome!.badge_met = true;
  f.outcome!.reviews[0]!.human_badge = true;
  expect(standardSupport(f)?.short).toBe(false);
  expect(voteSummary(f)?.filters).toEqual(["support"]);
  f.outcome!.quorum_needed = 3;
  expect(voteSummary(f)?.filters).toContain("shortfall");
  expect(reviewBasis(f)?.source).toBe("maintainer");
  expect(standardSupport({...f, state:"in-review", verified:null})).toMatchObject({severity:"critical", count:1});
  expect(voteSummary({...f, state:"in-review", verified:null})?.filters).not.toContain("shortfall");
  for (const state of ["refuted","duplicate","withdrawn","escalated-review","maintainer-decision"] as const) {
    expect(standardSupport({...f,state})).toBeNull();
  }
  expect(standardSupport({...f, reviewUnavailable:true})).toBeNull();
  expect(standardSupport({...f, uncertainReviewLink:true})).toBeNull();
  expect(voteSummary({...f, uncertainReviewLink:true})?.filters).not.toContain("shortfall");
});

it("includes zero-vote automatic acceptances without treating the model as a reviewer", () => {
  const f = record();
  f.verified = "medium";
  Object.assign(f.outcome!, {reviews:[], support:0, refute:0, duplicate:{}, quorum_needed:3, badge_needed:false});
  expect(standardSupport(f)).toMatchObject({count:0, required:3, short:true, expert:null});
  expect(voteSummary(f)?.filters).toEqual(["none","below","shortfall"]);
  expect(reviewBasis(f)?.source).toBe("automatic");
});

it("compares duplicate targets without treating each duplicate vote as a disagreement", () => {
  const f = record();
  f.state = "in-review";
  Object.assign(f.outcome!, {
    support:0, refute:0, duplicate:{"FND-000022":2},
    reviews:[{reviewer:3,counted:true},{reviewer:4,counted:true},
      {reviewer:5,counted:false,verdict:"duplicate-of",duplicate_of:"FND-000023"}],
  });
  expect(voteSummary(f)?.filters).toEqual(["duplicate"]);
  f.outcome!.duplicate = {"FND-000022":1,"FND-000023":1};
  expect(voteSummary(f)).toEqual({count:2,filters:["duplicate","mixed","targets"],
    label:"0 supporting · 0 refuting · 2 duplicate across 2 targets"});
  f.outcome!.duplicate = {"FND-000022":1};
  f.outcome!.support = 1;
  expect(voteSummary(f)?.filters).toEqual(["support","duplicate","mixed"]);
  f.outcome!.support = 0;
  f.outcome!.refute = 1;
  expect(voteSummary(f)?.filters).toEqual(["refute","duplicate","mixed"]);
  expect(voteSummary({...f, reviewUnavailable:true})).toBeNull();
});

it("flags accepted findings once with each reason, without reclassifying the decision", () => {
  const f = record("accepted");
  f.source = "repo";
  f.verified = "high";
  Object.assign(f.outcome!, {quorum_needed:2, badge_needed:true, badge_met:false, refute:1,
    duplicate:{"FND-000022":1,"FND-000023":1}, rescope_proposed:true, reviews:[
      {counted:true,reviewer:3,verdict:"valid-narrower",level:"high"},
      {counted:true,reviewer:4,verdict:"invalid"},
      {counted:false,reviewer:5,verdict:"valid",level:"critical"},
    ]});
  expect(acceptanceChecks(f)).toEqual(["1 refuting vote","2 duplicate votes","Narrower scope proposed",
    "Below standard quorum","Required expert support missing"]);
  expect(reviewBasis(f)?.source).toBe("maintainer");
  expect(acceptanceChecks({...f,uncertainReviewLink:true})).toEqual([]);
  expect(acceptanceChecks({...f,reviewUnavailable:true})).toEqual([]);
  expect(acceptanceChecks({...f,state:"in-review"})).toEqual([]);
  Object.assign(f.outcome!, {badge_met:true,duplicate:{},refute:0,rescope_proposed:false,quorum_needed:1});
  expect(acceptanceChecks(f)).toEqual([]);
  f.outcome!.reviews = [];
  expect(acceptanceChecks(f)).toEqual(["No counted votes"]);
});

it("orders pending claims by current counted reviewers then original report date, keeping gaps out of zero", () => {
  const base = {...record(),state:"in-review" as const,created:"2026-01-02"};
  const empty = {...base,outcome:{...base.outcome!,reviews:base.outcome!.reviews.filter(r=>!r.counted)}};
  const items = [base,{...empty,id:"z"},{...empty,id:"a"},{...empty,id:"older",created:"2026-01-01"},
    {...empty,id:"gap",uncertainReviewLink:true},{...empty,id:"missing",outcome:undefined},
    {...empty,id:"unavailable",reviewUnavailable:true},{...empty,id:"undated",created:""}];
  const pending = pendingReviews(items);
  expect(pending.zero).toBe(4);
  expect(pending.counts.get(base.id)).toBe(1);
  expect(pending.ordered.map(f=>f.id)).toEqual(["older","a","z","undated",base.id,"gap","missing","unavailable"]);
  expect(items[0]).toBe(base);
});

it("separates participant votes from decisions and excludes incomplete and intake records from coverage", () => {
  const base:FindingRow = {...record(),source:"repo",claimed:"critical"};
  expect(reviewCoverage(base)).toEqual(["accepted-counted"]);
  const none = {...base,outcome:{...base.outcome!,reviews:base.outcome!.reviews.filter(r=>!r.counted)}};
  expect(reviewCoverage(none)).toEqual(["accepted-none"]);
  expect(reviewCoverage({...none,state:"reopened"})).toEqual(["pending-none"]);
  const pending:FindingRow = {...base,state:"contested",outcome:{...base.outcome!,support:1}};
  expect(reviewCoverage(pending)).toEqual(["pending-counted","priority"]);
  expect(reviewCoverage({...pending,claimed:"medium"})).toEqual(["pending-counted"]);
  expect(reviewCoverage({...pending,outcome:{...pending.outcome!,support:0}})).toEqual(["pending-counted"]);
  expect(reviewCoverage({...pending,state:"refuted"})).toEqual([]);
  expect(reviewCoverage({...pending,source:"intake"})).toEqual([]);
  expect(reviewCoverage({...pending,outcome:undefined})).toEqual([]);
  expect(reviewCoverage({...pending,reviewUnavailable:true})).toEqual([]);
  expect(reviewCoverage({...pending,uncertainReviewLink:true})).toEqual([]);
});

it("orders current automatic decisions by inclusive cutoff across outcomes, excluding gaps and overrides", () => {
  function row(id:string, state:FindingRow["state"], at:string, decision?:string) {
    const f = record(decision);
    f.outcome!.designation!.at = at;
    return {...f,id,state,source:"repo" as const};
  }
  const now = new Date("2026-12-15T23:59:59Z");
  const rows = [
    row("C","accepted","2026-12-02"),
    row("B","duplicate","2026-12-01"),
    row("A","refuted","2026-12-01"),
    row("D","accepted","2026-11-30"),
    row("E","refuted","2026-12-02","refuted"),
    {...row("F","accepted","2026-12-01"),uncertainReviewLink:true},
    {...row("G","refuted","2026-12-01"),reviewUnavailable:true},
    row("H","in-review","2026-12-01"),
  ];
  const result = openModelReviews(rows,14,now);
  expect(result.ordered.map(f => f.id)).toEqual(["A","B","C"]);
  expect(result.deadlines.get("A")).toBe("2026-12-15");
  expect(openModelReviews(rows,14,new Date("2026-12-16")).ordered.map(f => f.id)).toEqual(["C"]);
});

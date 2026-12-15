import { describe, expect, it } from "vitest";
import { elapsed, operations } from "../src/lib/operations.ts";

const end = "2026-12-10T00:00:00Z";
const at = (hours: number) => new Date(Date.parse(end) - hours * 3_600_000).toISOString();
const lease = { id:"L1", holder:1, task:"task", issued_at:at(12), state:"expired" as const, submissions:[] };
const event = (op:string, object:string, hours:number, new_state:string|null = null, prior_state:string|null = null) =>
  ({op, object, at:at(hours), new_state, prior_state});

describe("review operations", () => {
  it("counts unique recent starts and separates missing submissions from return visits", () => {
    const d = operations([
      lease, lease, {...lease,id:"L2",submissions:["url"]}, {...lease,id:"L3",holder:2,state:"released",release_reason:"blocked-tool"},
      {...lease,id:"L4",issued_at:at(169)}, {...lease,id:"L5",issued_at:at(-1)}, {...lease,id:"L6",task:"other",state:"active"},
    ], [], end);
    expect(d).toMatchObject({starts:4, expired:1, released:1, blocked:1, submitted:1, repeated:1});
  });

  it("pairs first events by object in either order and ignores incomplete, reversed and out-of-window pairs", () => {
    const d = operations([], [
      event("lease.submission","A",6), event("lease.submission","A",7), event("lease.issue","A",9),
      event("lease.issue","B",4), event("lease.submission","B",1), event("lease.submission","C",5),
      event("lease.issue","D",3), event("lease.submission","D",4),
      event("lease.issue","E",169), event("lease.submission","E",48),
      event("intake.record","F",8,"intake"), event("intake.state","F",7,"merged"),
      event("intake.record","G",2,"intake","intake"), event("intake.state","G",0,"merged"),
      event("intake.record","H",2,"intake"), event("intake.state","H",-1,"merged"),
    ], end)!;
    expect(d.toSubmit.count).toBe(2);
    expect(elapsed(d.toSubmit.value)).toBe("2 h 30 min");
    expect(d.toMerge).toEqual({count:1,value:3_600_000});
  });

  it("distinguishes no sample from an instant receipt", () => {
    expect(operations([],[],"bad")).toBeNull();
    expect(elapsed(operations([],[],end)!.toSubmit.value)).toBe("No sample");
    expect(elapsed(0)).toBe("<1 min");
  });
});

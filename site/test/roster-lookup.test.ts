import { afterEach, expect, it, vi } from "vitest";
import { idPages } from "../src/lib/id-pages.ts";
import { profileLinks } from "../src/lib/profile-links.ts";
import { rosterLookup, rosterRows } from "../src/lib/roster-lookup.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const flush = () => new Promise(resolve=>setImmediate(resolve));

it("fetches only needed public names and resolves collisions before paging", async () => {
  const people = Array.from({length:10000},(_,i)=>({
    id:i+1,login:"person-"+i,records:i,overall:i+2,observer:false,reviews:{},
  }));
  people[9999]!.login = "PERSON-0";
  people[9998]!.login = "U8";
  const {unique} = profileLinks(people);
  const rows = rosterRows(people,unique);
  expect(rows).toHaveLength(9998);
  const {ranges,files} = idPages(rows,row=>row[0].toLowerCase(),256);
  const notify = vi.fn();
  const lookup = rosterLookup(ranges,new Map([["person-1","/people/person-1/"]]),notify);
  let running = 0, peak = 0;
  const fetch = vi.fn(async (path:string,opts:RequestInit) => {
    peak = Math.max(peak,++running);
    await flush();
    running--;
    expect(opts).toMatchObject({credentials:"omit",redirect:"error"});
    expect(path).toMatch(/^\/fleet\/profiles\/[a-f0-9]{64}\.json$/);
    return {ok:true,json:async()=>JSON.parse(files.get(path.split("/").at(-1)!.slice(0,-5))!)};
  });
  vi.stubGlobal("fetch",fetch);
  expect(lookup.profiles.get("person-1")).toBe("/people/person-1/");
  expect(lookup.profiles.get("person-0")).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
  expect(lookup.credits.get("person-1")).toBeUndefined();
  lookup.credits.get("person-1");
  await flush();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(lookup.credits.get("person-1")).toEqual([2,1,3,0]);
  for (const key of unique.keys()) lookup.profiles.get(key);
  await vi.waitFor(()=>expect(notify).toHaveBeenCalledTimes(files.size));
  expect(peak).toBe(4);
  expect(fetch).toHaveBeenCalledTimes(files.size);
  expect(lookup.profiles.get("u8")).toBe("/people/u9999/");
  expect(lookup.profiles.get("person-0")).toBeUndefined();
  expect(lookup.credits.get("person-9997")).toEqual([9998,9997,9999,0]);
});

it("retains fallback links and retries a malformed page on a subsequent lookup", async () => {
  vi.useFakeTimers({toFake:["setTimeout"]});
  const notify = vi.fn();
  const lookup = rosterLookup([["alice","bob","a".repeat(64)]],new Map(),notify);
  const alice = ["Alice",1,1,0,0];
  const fetch = vi.fn().mockResolvedValueOnce({ok:true,json:async()=>[alice,alice]})
    .mockResolvedValueOnce({ok:true,json:async()=>[alice,["bob",2,3,1,0]]});
  vi.stubGlobal("fetch",fetch);
  lookup.profiles.get("alice");
  await flush();
  expect(lookup.profiles.get("alice")).toBeUndefined();
  expect(notify).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(15000);
  lookup.profiles.get("bob");
  await flush();
  expect(lookup.profiles.get("alice")).toBe("/people/Alice/");
  expect(lookup.credits.get("bob")).toEqual([2,3,1,0]);
  expect(notify).toHaveBeenCalledTimes(1);
});

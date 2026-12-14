import { afterEach, expect, it, vi } from "vitest";
import { rankFiles } from "../src/lib/rank-files.ts";
import { rankReader } from "../src/lib/rank-lookup.ts";

afterEach(()=>{vi.unstubAllGlobals();});

function directory(total:number) {
  const people = Array.from({length:total},(_,i)=>({
    id:10000+i,login:"person-"+String(i).padStart(6,"0"),records:i,observer:false,reviews:{},
  }));
  // Across a handle page boundary and on different ID pages.
  if (total===513) people[512]!.login = people[170]!.login.toUpperCase();
  const {files,hash} = rankFiles(people);
  const path = "/leaderboards/directory/"+hash+".json";
  const fetch = vi.fn(async (url:string,options:RequestInit)=>{
    expect(options).toMatchObject({credentials:"omit",redirect:"error"});
    expect(url).toMatch(/^\/leaderboards\/directory\/[a-f0-9]{64}\.json$/);
    const file = files.get(url.split("/").at(-1)!.slice(0,-5));
    return {ok:!!file,json:async()=>JSON.parse(file!)};
  });
  vi.stubGlobal("fetch",fetch);
  return {lookup:rankReader(path),fetch,files};
}

it("retains a single lazy file for small directories",async()=>{
  const {lookup,fetch,files} = directory(512);
  expect(files.size).toBe(1);
  expect(fetch).not.toHaveBeenCalled();
  await lookup({kind:"account",value:"10000"});
  await lookup({kind:"handle",value:"person-000010"});
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("resolves reused handles across pages without losing either ID's credit",async()=>{
  const {lookup,fetch} = directory(513);
  const key = "person-000170";
  const result = await lookup({kind:"handle",value:key.toUpperCase()});
  expect(result.handles.get(key)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const n of [170,512]) {
    const value = String(10000+n);
    const page = await lookup({kind:"account",value});
    expect(page.ids.get(value)?.records).toBe(n);
    expect(page.handles.get(key)).toBeNull();
  }
});

it("shares reads, retries failed pages and bounds a lookup in a large directory", async()=>{
  const {lookup,fetch} = directory(10000);
  const empty = await lookup({kind:"account",value:"9"});
  expect(empty.ids.size).toBe(0);
  expect(fetch).toHaveBeenCalledTimes(1);
  const query = {kind:"account",value:"19999"} as const;
  fetch.mockRejectedValueOnce(Error("offline"));
  await expect(lookup(query)).rejects.toThrow("offline");
  const [a,b] = await Promise.all([lookup(query),lookup(query)]);
  expect(a).toBe(b);
  expect(a.ids.size).toBeLessThanOrEqual(256);
  expect(a.ids.get(query.value)?.records).toBe(9999);
  expect(fetch).toHaveBeenCalledTimes(3);
  const key = "person-001234";
  expect((await lookup({kind:"handle",value:key})).handles.get(key)?.id).toBe(11234);
});

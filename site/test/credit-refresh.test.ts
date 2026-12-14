import {afterEach,expect,it,vi} from "vitest";
import {creditRefresh} from "../src/lib/credit-refresh.ts";
import {rankFiles} from "../src/lib/rank-files.ts";

afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
const before = Date.parse("2026-01-01");
const current = "2026-01-02T00:00:00Z";
const path = "/leaderboards/directory/"+"a".repeat(64)+".json";
function setup(size:number) {
  vi.useFakeTimers().setSystemTime(new Date("2026-01-03"));
  const {files,hash} = rankFiles(Array.from({length:size},(_,i)=>({
    id:10000+i,login:"person-"+i,records:i,observer:false,reviews:{},
  })));
  const manifest = {schema:"sphincs-content-manifest/1",baseline:"R1",generated_from_snapshot:current,rank_directory_sha256:hash};
  const fetch = vi.fn(async (url:string,options:RequestInit)=>{
    expect(options).toMatchObject({credentials:"omit",redirect:"error",cache:"no-store"});
    if (url==="/data/content-manifest.json") return Response.json(manifest);
    const key = url.match(/^\/leaderboards\/directory\/([a-f0-9]{64})\.json$/)?.[1];
    if (!key || !files.has(key)) throw Error("Unexpected path");
    return new Response(files.get(key));
  });
  vi.stubGlobal("fetch",fetch);
  return {fetch,manifest,files,hash,check:creditRefresh("R1")};
}

it("reads only the manifest, directory and one account page for 10,000 participants",async()=>{
  const {check,fetch,hash} = setup(10000);
  const updated = await check("19999",before,path);
  expect(updated).toMatchObject({person:{id:19999,records:9999}});
  expect(fetch).toHaveBeenCalledTimes(3);
  const unchanged = await check("19999",Date.parse(current),"/leaderboards/directory/"+hash+".json");
  expect(unchanged.message).toMatch(/No newer/);
  expect(fetch).toHaveBeenCalledTimes(4);
});
it("refuses a stale or unrelated publication and a mismatched directory",async()=>{
  const {check,manifest,fetch,files,hash} = setup(1);
  for (const date of ["bad","2025-01-01","2030-01-01","2026-01-01"]) {
    manifest.generated_from_snapshot=date;
    expect(await check("10000",before,path)).not.toHaveProperty("at");
  }
  manifest.generated_from_snapshot=current;
  manifest.baseline="R2";
  expect(await check("10000",before,path)).not.toHaveProperty("at");
  expect(fetch).toHaveBeenCalledTimes(5);
  manifest.baseline="R1";
  files.set(hash,"[]");
  expect(await check("10000",before,path)).not.toHaveProperty("at");
});
it("honors a directory retry delay and distinguishes an absent account",async()=>{
  const {check,fetch,manifest} = setup(1);
  fetch.mockResolvedValueOnce(Response.json(manifest)).mockResolvedValueOnce(new Response(null,{status:429,headers:{"Retry-After":"90"}}));
  expect((await check("888",before,path)).message).toContain("Retry after");
  await check("888",before,path);
  expect(fetch).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(90000);
  expect(await check("888",before,path)).toMatchObject({at:Date.parse(current),person:undefined});
});

it("updates record credit independently of missing points and recovers when the ledger returns", async () => {
  const {check,manifest,fetch} = setup(2);
  Object.assign(manifest,{points_ledger_reported:false});
  const first = await check("10001",before,path);
  expect(first).toMatchObject({ledgerReported:false,person:{records:1}});
  expect(first.message).toMatch(/Points are unavailable/);
  if (!("at" in first)) throw Error("Missing credit publication");
  Object.assign(manifest,{points_ledger_reported:true,generated_from_snapshot:"2026-01-02T12:00:00Z"});
  expect(await check("10001",first.at,first.path)).toMatchObject({ledgerReported:true,person:{records:1}});
  Object.assign(manifest,{points_ledger_reported:"false"});
  expect(await check("10001",before,path)).not.toHaveProperty("at");
  expect(fetch).toHaveBeenCalledTimes(5);
});

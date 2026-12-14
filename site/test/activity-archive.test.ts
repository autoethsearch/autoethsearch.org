import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const script = readFileSync(new URL("../public/js/activity.js",import.meta.url),"utf8");
const flush = () => new Promise(resolve=>setImmediate(resolve));

function setup(scope = "leases") {
  const events:Record<string,()=>void> = {};
  const listen = (name:string,handler:()=>void) => {events[name]=handler;};
  const link = () => ({href:"",hidden:true,removeAttribute(){this.href="";}});
  const newer = link(), older = link();
  const navigation = {children:[newer,older], hidden:true};
  const status = {textContent:""};
  const input = {value:"",addEventListener:listen};
  const controls = {input,button:{addEventListener:listen},output:status,"[data-log-matches]":navigation};
  const panel = {dataset:{index:"/activity/search/test.json",page:"3",scope,size:"250",total:"1250"},
    querySelector:(key:keyof typeof controls)=>controls[key]};
  const data = Array.from({length:1250},(_,i)=>[0,550,1249].includes(i) ? "alice release" : "bob claim");
  const table = {parentElement:{hidden:false},querySelectorAll:()=>data.slice(500,750).map(textContent=>({cells:[{textContent}],dataset:{}}))};
  const document = {querySelector:(key:string)=>key==="[data-log-search]" ? panel : table,querySelectorAll:()=>[]};
  const fetch = vi.fn(async()=>({ok:true,json:async()=>data}));
  const location = {hash:"",pathname:"/activity/archive/leases/3/",search:""};
  const history = {replaceState:vi.fn()};
  runInNewContext(script,{window:{addEventListener:listen},document,fetch,AbortSignal,URLSearchParams,history,location});
  const search = (value:string) => {input.value=value;events.input!();};
  return {fetch,search,newer,older,navigation,status,table};
}

it("skips pages without matches and ignores results for an earlier search", async () => {
  const {fetch,search,newer,older,navigation,status} = setup();
  expect(fetch).not.toHaveBeenCalled();
  search("bob");
  search("Alice release");
  await flush();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("/activity/search/test.json",expect.objectContaining({credentials:"omit"}));
  expect(status.textContent).toBe("1 on this page · 3 across all pages");
  expect(newer.href).toBe("/activity/leases/#log=Alice+release");
  expect(older.href).toBe("/activity/archive/leases/5/#log=Alice+release");
  search("");
  expect(navigation.hidden).toBe(true);
  expect(status.textContent).toBe("250 of 250 shown");
});

it("keeps local results when an index is truncated and retries on edit", async () => {
  const {fetch,search,status,table} = setup();
  fetch.mockResolvedValueOnce({ok:true,json:async()=>[]});
  search("alice");
  await flush();
  expect(status.textContent).toContain("1 on this page · Other pages unavailable");
  expect(table.parentElement.hidden).toBe(false);
  search("alice release");
  await flush();
  expect(status.textContent).toContain("3 across all pages");
});

it("keeps a personal search on the same numeric account when paging", async () => {
  const {search,newer,older} = setup("u9000007");
  search("alice release");
  await flush();
  expect(newer.href).toBe("/activity/people/u9000007/#log=alice+release");
  expect(older.href).toBe("/activity/people/u9000007/5/#log=alice+release");
});

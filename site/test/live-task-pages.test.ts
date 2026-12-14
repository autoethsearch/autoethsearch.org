import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { idPages } from "../src/lib/id-pages.ts";

it("keeps small directories inline and bounds lookups across ID widths", () => {
  const ids = Array.from({length:10000},(_,i) => "TASK-"+(1005000-i));
  const pages = idPages(ids,id=>id,512);
  expect(pages.inline).toEqual([]);
  expect(pages.ranges).toHaveLength(20);
  expect(idPages(ids.slice(0,512),id=>id,512).inline).toEqual(ids.slice(0,512));
  expect(idPages(ids.slice().reverse(),id=>id,512).ranges).toEqual(pages.ranges);
  const found = pages.ranges.flatMap(([first,last,hash]) => {
    const rows:string[] = JSON.parse(pages.files.get(hash)!);
    expect(rows.length).toBeLessThanOrEqual(512);
    expect(rows.every(id=>first<=id && id<=last)).toBe(true);
    return rows;
  });
  expect(found).toEqual(ids.slice().sort());
});

it("loads one evidence page, ignores delayed replies and allows retry without losing live details", async () => {
  const record = {round:1,state:"accepted",reviewers:2,baseline:"R1",gap:null,decision:["DEC-1","Maintainer decision"]};
  const claims = idPages(["FND-1","FND-2"].map(id=>[id,record] as const),r=>r[0],1);
  const tasks = idPages(["TASK-1","TASK-2"],id=>id,1);
  const dataset = {claimPages:JSON.stringify(claims.ranges),taskPages:JSON.stringify(tasks.ranges),
    evidence:"[]",published:"[]",kinds:'["finding-review"]',states:'["open"]',tracks:'["engineering"]'};
  const elements:Record<string,ReturnType<typeof element>> = {};
  function element() {
    return {hidden:true,href:"",textContent:"",addEventListener(){},setAttribute(){},removeAttribute(){}};
  }
  const get = (k:string)=>elements[k]??=element();
  const document = {querySelector:()=>({dataset,querySelector:get})};
  const location = {hash:""};
  let check:()=>Promise<void>, release:()=>void;
  const window = {addEventListener(_key:string,fn:typeof check){check=fn;}};
  let fail = true;
  const calls:string[] = [];
  const fetch = async (path:string,opts:RequestInit) => {
    calls.push(path);
    expect(opts.credentials).toBe("omit");
    expect(opts.redirect).toBe("error");
    if (path.startsWith("/api/")) {
      const id = path.split("/").at(-1)!;
      const subject = id.replace("TASK","FND");
      return {ok:true,json:async()=>({id,subject,targets:[subject],title:id,kind:"finding-review",flagged:false,
        synthetic:true,baseline:"R1",state:"open",skill_track:"engineering",min_tier:"T2",active:1,fulfilled:0,
        slots:2,tools_needed:[],available_at:"2026-12-10",finding_review:{finding:subject,round:1,escalation:false}})};
    }
    const hash = path.split("/").at(-1)!.slice(0,-5);
    if (hash===claims.ranges[0]![2]) await new Promise<void>(resolve=>{release=resolve;});
    if (claims.files.has(hash) && fail) return {ok:false};
    return {ok:true,json:async()=>JSON.parse((claims.files.get(hash) ?? tasks.files.get(hash))!)};
  };
  runInNewContext(readFileSync(new URL("../public/js/live-task.js",import.meta.url),"utf8"),
    {window,document,fetch,location,AbortSignal,AbortController,setTimeout(){},clearTimeout(){}});
  async function go(id:string) {
    location.hash="#task="+id;
    await check();
    await new Promise(resolve=>setImmediate(resolve));
  }
  await go("TASK-1");
  expect(calls).toHaveLength(3);
  expect(get("[data-review]").hidden).toBe(true);
  await go("TASK-2");
  expect(get("[data-record-error]").hidden).toBe(false);
  expect(get("section").hidden).toBe(false);
  expect(get("[data-definition]").href).toBe("/node/TASK-2/");
  fail=false;
  await go("TASK-2");
  expect(get("[data-record-error]").hidden).toBe(true);
  expect(get("[data-decision]").href).toBe("/findings/FND-2/#DEC-1");
  release!();
  await new Promise(resolve=>setImmediate(resolve));
  expect(get("[data-claim]").href).toBe("/findings/FND-2/");
  await go("TASK-3");
  expect(calls).toHaveLength(10);
  expect(get("[data-review]").hidden).toBe(true);
  expect(get("[data-definition]").hidden).toBe(true);
});

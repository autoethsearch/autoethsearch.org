import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";

const script = readFileSync(new URL("../public/js/copy.js", import.meta.url), "utf8");

function page(writeText?: (text:string) => Promise<void>) {
  const button = (target:string) => {
    const attrs = new Map([["data-copy-target",target],["data-copy-status",target+"-status"]]);
    return {
      hidden:true, attrs, getAttribute:(k:string)=>attrs.get(k),
      setAttribute:(k:string,v:string)=>attrs.set(k,v), removeAttribute:(k:string)=>attrs.delete(k),
      click:async()=>{},
      addEventListener(_name:string,handler:()=>Promise<void>) { this.click = handler; },
    };
  };
  const join = button("prompt"), install = button("command");
  const status = { textContent:"" }, other = { textContent:"" };
  const elements = new Map([["prompt",{textContent:"  Join line  "}],["command",{textContent:"Setup command"}],
    ["prompt-status",status],["command-status",other]]);
  const select = vi.fn();
  const document = {
    querySelectorAll:()=>[join,install], getElementById:(id:string)=>elements.get(id),
    activeElement:join, hidden:false, createRange:()=>({selectNodeContents:select}), execCommand:vi.fn(()=>false),
  };
  const window = { getSelection:()=>({removeAllRanges:vi.fn(),addRange:vi.fn()}) };
  const timers = new Set<()=>void>();
  runInNewContext(script, {document,window,navigator:{clipboard:{writeText}},
    setTimeout:(fn:()=>void)=>{timers.add(fn);return fn;},clearTimeout:(fn:()=>void)=>timers.delete(fn)});
  return {join,install,status,other,document,window,select,timers};
}

it("ignores an older denial after another button copied its own text", async () => {
  let deny!: () => void;
  const first = new Promise<void>((_,reject)=>{deny=()=>reject(new Error("denied"));});
  const write = vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce(undefined);
  const p = page(write);
  const pending = p.join.click();
  expect(p.join.attrs.get("aria-busy")).toBe("true");
  await p.install.click();
  deny();
  await pending;
  expect(write.mock.calls).toEqual([["Join line"],["Setup command"]]);
  expect(p.select).not.toHaveBeenCalled();
  expect(p.join.attrs.has("aria-busy")).toBe(false);
  expect(p.status.textContent).toBe("");
  expect(p.other.textContent).toBe("Copied to clipboard.");
  expect(p.install.attrs.get("data-copy-state")).toBe("copied");
  for (const expire of p.timers) expire();
  expect(p.install.attrs.has("data-copy-state")).toBe(false);
});

it("keeps a failed retry visible even when the original attempt finishes late", async () => {
  let resolve!: () => void;
  const pending = new Promise<void>(ok=>{resolve=ok;});
  const p = page(vi.fn().mockReturnValueOnce(pending).mockImplementationOnce(()=>{throw Error("blocked");}));
  const first = p.join.click();
  await p.join.click();
  resolve();
  await first;
  expect(p.select).toHaveBeenCalledTimes(1);
  expect(p.join.attrs.get("data-copy-state")).toBe("failed");
  expect(p.status.textContent).toContain("copy it by hand");
  expect(p.timers.size).toBe(0);
});

it("handles an unavailable selection and preserves focus changes during a denial", async () => {
  const p = page();
  p.window.getSelection = () => { throw Error("unavailable"); };
  await p.join.click();
  expect(p.join.attrs.get("data-copy-state")).toBe("failed");
  const q = page(async()=>{throw Error("blocked");});
  const pending = q.join.click();
  q.document.activeElement = q.install;
  await pending;
  expect(q.select).not.toHaveBeenCalled();
  expect(q.status.textContent).toContain("copy it by hand");
});

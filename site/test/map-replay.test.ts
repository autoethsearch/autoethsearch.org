import { afterEach, expect, it, vi } from "vitest";
import { mapReplay } from "../src/lib/map-replay.ts";

afterEach(()=>{
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  vi.useFakeTimers();
  const day = () => Object.assign(new EventTarget(),{
    getAttribute:()=> "false",click:vi.fn(),focus:vi.fn(),scrollIntoView:vi.fn(),
  });
  const days = Array.from({length:7},day);
  const panels = days.map((_,i)=>({dataset:{summary:"Day "+i},
    querySelectorAll:()=>i === 3 ? [] : [{dataset:{weekZoom:String(i%2)}}]}));
  const week = Object.assign(new EventTarget(),{open:false,querySelectorAll:(s:string)=>s==="[data-map-day]"?days:panels});
  const play = Object.assign(new EventTarget(),{textContent:""});
  const slider = Object.assign(new EventTarget(),{value:"",valueAsNumber:0,setAttribute:vi.fn()});
  const status = {textContent:""};
  const details = new EventTarget();
  const controls = {button:play,input:slider,"[role=status]":status,"[data-day-details]":details};
  const replay = Object.assign(new EventTarget(),{open:false,hidden:true,querySelector:(s:keyof typeof controls)=>controls[s]});
  const topics = [0,1].map(()=>({classList:{toggle:vi.fn(),remove:vi.fn()}}));
  const atlas = {classList:{add:vi.fn(),remove:vi.fn()},querySelector:(s:string)=>s==="[data-replay]"?replay:week,
    querySelectorAll:()=>topics};
  const doc = Object.assign(new EventTarget(),{hidden:false});
  vi.stubGlobal("document",doc);
  vi.stubGlobal("window",new EventTarget());
  mapReplay(atlas as unknown as HTMLElement);
  expect(replay.hidden).toBe(false);
  replay.open=true;
  replay.dispatchEvent(new Event("toggle"));
  return {replay,play,slider,status,details,week,days,topics,doc};
}

it("plays seven UTC dates once on request and keeps empty days visible",()=>{
  const {play,status,topics,slider} = setup();
  vi.advanceTimersByTime(6000);
  expect(status.textContent).toBe("Day 6");
  play.dispatchEvent(new Event("click"));
  expect(status.textContent).toBe("Day 0");
  vi.advanceTimersByTime(6000);
  expect(slider.setAttribute).toHaveBeenLastCalledWith("aria-valuetext","Day 3");
  for (const t of topics) expect(t.classList.toggle).toHaveBeenLastCalledWith("replayed",false);
  vi.advanceTimersByTime(12000);
  expect(status.textContent).toBe("Day 6");
  expect(play.textContent).toBe("Replay week");
  expect(vi.getTimerCount()).toBe(0);
});

it("pauses on manual input and hidden tabs, then returns focus to the selected date",()=>{
  const {play,status,slider,days,details,week,doc,replay,topics} = setup();
  play.dispatchEvent(new Event("click"));
  slider.valueAsNumber=4;
  slider.dispatchEvent(new Event("input"));
  vi.advanceTimersByTime(3000);
  expect(status.textContent).toBe("Day 4");
  play.dispatchEvent(new Event("click"));
  vi.advanceTimersByTime(2000);
  doc.hidden=true;
  doc.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(4000);
  expect(status.textContent).toBe("Day 5");
  doc.hidden=false;
  details.dispatchEvent(new Event("click"));
  expect(replay.open).toBe(false);
  expect(week.open).toBe(true);
  expect(days[5]!.click).toHaveBeenCalledOnce();
  expect(days[5]!.focus).toHaveBeenCalledOnce();
  for (const t of topics) expect(t.classList.remove).toHaveBeenCalledWith("replayed");
});

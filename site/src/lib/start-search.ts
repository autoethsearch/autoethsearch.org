import { pageSize, periodUrl } from "./period.ts";
import { utc } from "./format.ts";

type Start = {id:string; holder:number; task:string; issued_at:string};
type Block = {at:string; starts:Start[]};
type Index = {
  people:Record<string,string>;
  tasks:Record<string,string>;
  blocks:[string,[string,number,string,number][]][];
};

// Keep the exact order used by the period pages. Repeated titles and handles
// are stored once. No lease contents or notes are part of the index.
export function startIndex(blocks:Block[],login:(id:number)=>string,titles:Map<string,string>):Index {
  const people:Index["people"] = Object.create(null);
  const tasks:Index["tasks"] = Object.create(null);
  const rows:Index["blocks"] = [];
  for (const {at,starts} of [...blocks].reverse()) {
    if (!starts.length) continue;
    rows.push([at,starts.map(l => {
      people[l.holder] ??= login(l.holder);
      tasks[l.task] ??= titles.get(l.task) ?? l.task;
      return [l.id,l.holder,l.task,Date.parse(l.issued_at)];
    })]);
  }
  return {people,tasks,blocks:rows};
}

export function startRows(index:Index,total:number) {
  const rows = index.blocks.flatMap(([period,items]) => {
    const start = Date.parse(period);
    if (!Number.isFinite(start) || new Date(start).toISOString() !== period) throw Error("Invalid period");
    return items.map(([id,holder,task,at],i) => {
      const name = index.people[holder], title = index.tasks[task];
      if (!Number.isSafeInteger(holder) || holder <= 0 || typeof id !== "string" || !id ||
          typeof name !== "string" || typeof task !== "string" || typeof title !== "string" ||
          !Number.isSafeInteger(at) || at < start || at >= start + 14400000) throw Error("Invalid start");
      const time = utc(at).text;
      return {id,holder,name,title,task,time,period,handle:name.toLowerCase(),
        text:[name,task,title,time,id].join(" ").toLowerCase(),
        href:periodUrl(period,1+Math.floor(i/pageSize))+"#start-"+encodeURIComponent(id)};
    });
  });
  if (rows.length !== total) throw Error("Incomplete start index");
  return rows;
}

export function findStarts(rows:ReturnType<typeof startRows>,query:string,period?:string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return rows.filter(row => (!period || row.period === period) && terms.every(term =>
    term.startsWith("@") ? row.handle === term.slice(1) :
    /^u[1-9]\d*$/.test(term) ? term === "u"+row.holder : row.text.includes(term)));
}

// Scope after computing links. Other tasks in the same four-hour block
// still occupy rows on the published period pages.
export function topicStarts(rows:ReturnType<typeof startRows>,date:string,task:string) {
  return rows.filter(row => row.task === task && row.period.slice(0,10) === date);
}

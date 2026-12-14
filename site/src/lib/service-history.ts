import type { SnapshotAuditEntry } from "@sphincs/checker";

// Use the published audit order and page size so the URL points to the exact event.
const series = [
  ["lease.issue", "Task starts"],
  ["lease.submission", "Submissions"],
  ["lease.fulfill", "Fulfilled leases"],
  ["content.sync", "Repository syncs"],
  ["control.pause", "Pause events"],
  ["control.resume", "Resume events"],
] as const;
const dayMs = 86400000;
export function serviceHistory(entries: Pick<SnapshotAuditEntry, "seq"|"at"|"op">[], stamp: string, pageSize: number) {
  const end = Date.parse(stamp);
  if (!Number.isFinite(end) || !entries.length) return null;
  const start = Math.floor(end/dayMs)*dayMs - 29*dayMs;
  const dates = Array.from({length:30}, (_,i)=>new Date(start+i*dayMs).toISOString().slice(0,10));
  const rows = series.map(([op,label])=>({
    op, label, total:0, latest:"",
    days:dates.map(()=>({count:0, latest:""})),
  }));
  const index = new Map<string,typeof rows[number]>(rows.map(row=>[row.op,row]));
  let first = Infinity;
  for (const [i,entry] of entries.entries()) {
    const time = Date.parse(entry.at);
    if (!Number.isFinite(time) || time>end) continue;
    first = Math.min(first,time);
    const row = index.get(entry.op);
    if (!row || time < start) continue;
    const day = row.days[Math.floor((time-start)/dayMs)]!;
    const page = 1+Math.floor(i/pageSize);
    const href = "/audit/" + (page===1 ? "" : "page/"+page+"/") + "#seq-"+entry.seq;
    row.latest ||= href;
    day.latest ||= href;
    day.count++;
    row.total++;
  }
  if (!Number.isFinite(first)) return null;
  return {rows,dates,firstDay:Math.max(0,Math.floor((first-start)/dayMs))};
}

import { activeAt, type LeaseTiming } from "./fleet.ts";

type Lease = LeaseTiming & {id:string; task:string; holder:number};
type Task = {id:string; data?:unknown; holders:{lease:string; id:number}[]};

// Only publish links when both snapshot lists identify the same assignment.
// Check duplicates before the time filter so a reused lease ID cannot match.
export function assignmentLinks(tasks:Task[], leases:Lease[], now:number) {
  const candidates = new Map<string,{task:string; holder:number} | null>();
  for (const task of tasks) {
    for (const h of task.holders) {
      candidates.set(h.lease, candidates.has(h.lease) || !task.data ? null : {task:task.id,holder:h.id});
    }
  }
  const seen = new Set<string>();
  for (const l of leases) {
    if (seen.has(l.id)) candidates.delete(l.id);
    seen.add(l.id);
  }
  const links = new Map<string,string>();
  for (const l of activeAt(leases,now)) {
    const row = candidates.get(l.id);
    if (!row || row.task !== l.task || row.holder !== l.holder ||
        !Number.isSafeInteger(l.holder) || l.holder <= 0 ||
        !/^TASK-\d+$/.test(l.task) || !/^LSE-\d+$/.test(l.id)) continue;
    links.set(l.id, "/node/"+l.task+"/#assignment-"+l.id);
  }
  return links;
}

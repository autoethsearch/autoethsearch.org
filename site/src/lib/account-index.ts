import { activeAt, type LeaseTiming } from "./fleet.ts";

// Only a dated, explicit list can establish a zero count. Check each
// independently before applying defaults for missing snapshot fields.
export function publishedList<T>(rows:T[] | undefined | null, at:string | undefined) {
  const reported = Array.isArray(rows) && !!at && Number.isFinite(Date.parse(at));
  return {rows:reported ? rows : [],reported};
}

// Preserve publication order and credit each co-author at most once per record.
export function byAccount<T>(rows: Iterable<T>, owners: (row:T) => number | readonly number[]) {
  const index = new Map<number,T[]>();
  for (const row of rows) {
    const ids = owners(row);
    for (const id of typeof ids === "number" ? [ids] : new Set(ids)) {
      const bucket = index.get(id);
      if (bucket) bucket.push(row);
      else index.set(id,[row]);
    }
  }
  return index;
}

type Lease = LeaseTiming & {holder:number};
type Entry = {person:number; centipoints:number; seq:number};
export function accountActivity<L extends Lease,E extends Entry>(leases: L[], ledger: E[], now:number) {
  const active = activeAt(leases,now);
  const entries = byAccount(ledger,e => e.person);
  const points = new Map<number,number>();
  for (const [id,rows] of entries) {
    rows.sort((a,b) => b.seq - a.seq);
    points.set(id,rows.reduce((sum,e) => sum + e.centipoints,0));
  }
  return {active, activeByHolder:byAccount(active,l => l.holder), history:byAccount(leases,l => l.holder), entries, points};
}

// Only merged records supply this credit. A public role, sign-in or lease
// alone is not evidence that someone contributed to a record.
export function recordParticipants(record:{type:string; authors:readonly number[]; data:Record<string,unknown>}) {
  const {type,authors,data} = record;
  const ids:unknown[] = [...authors];
  if (type === "question") ids.push(data.asker,data.answerer);
  if (type === "lead" && Array.isArray(data.asker_credit)) ids.push(...data.asker_credit);
  return ids.filter((id):id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0);
}

// Use the same publication cutoff for the ledger, subject credit and every
// points board. Keep the original API snapshot intact for other consumers.
export function ledgerAt<T extends { at:string; person:number }>(entries:readonly T[], now:number) {
  const posted:T[] = [];
  const omitted = new Map<number,number>();
  for (const entry of entries) {
    if (Date.parse(entry.at) <= now) posted.push(entry);
    else omitted.set(entry.person, (omitted.get(entry.person) ?? 0) + 1);
  }
  return {posted, omitted, totalOmitted:entries.length-posted.length};
}

// An answer can be added long after the question's creation. Date only
// explicit authorship, and never substitute a pin date or a task start.
export function earliestAuthored<T extends {id:string; authors:readonly number[]; data:Record<string,unknown>}>(
  records:Iterable<T>, today:string,
) {
  const first = new Map<number,{date:string; records:T[]}>();
  for (const record of records) {
    const date = record.data.created;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) continue;
    const ms = Date.parse(date);
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10) !== date) continue;
    for (const id of new Set(record.authors)) {
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      const previous = first.get(id);
      if (!previous || date < previous.date) first.set(id,{date,records:[record]});
      else if (date === previous.date) previous.records.push(record);
    }
  }
  // Creation dates have day precision. IDs make ties stable without
  // implying an order of publication within a day.
  const sorted = [...first].sort(([a,x],[b,y]) => y.date.localeCompare(x.date) || a-b);
  return new Map(sorted.map(([id,{date,records}],order) => {
    records.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return [id,{date,records,order,record:records[0]!,count:records.length}] as const;
  }));
}

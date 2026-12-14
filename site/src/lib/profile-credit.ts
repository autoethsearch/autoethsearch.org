type Entry = {seq:number; person:number; subject:string; centipoints:number; reverses?:number|null};

export function priorEntry<T extends Entry>(entry:T, index:ReadonlyMap<number,T>) {
  const seq = entry.reverses;
  if (seq === null || seq === undefined || seq >= entry.seq) return;
  const prior = index.get(seq);
  if (prior?.person === entry.person && prior.subject === entry.subject) return prior;
}

export type SubjectCredit = {latest:number; net:number; count:number};

// The ledger names the finding, even when the event pays a reviewer.
// Never attribute the entire subject balance to an individual verdict.
export function profileCredit<K>(entries:readonly Entry[], trackOf:(seq:number) => K) {
  const subjects = new Map<string,SubjectCredit>();
  const tracks = new Map<K,number>();
  for (const e of entries) {
    const track = trackOf(e.seq);
    tracks.set(track,(tracks.get(track) ?? 0) + e.centipoints);
    const row = subjects.get(e.subject) ?? {latest:e.seq,net:0,count:0};
    row.latest = Math.max(row.latest,e.seq);
    row.net += e.centipoints;
    row.count++;
    subjects.set(e.subject,row);
  }
  return {subjects,tracks};
}

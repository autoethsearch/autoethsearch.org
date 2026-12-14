import { profileCredit } from "./profile-links.ts";
import type { RankPerson } from "./rank-lookup.ts";

type Credit = [number,number,number,number];
type Range = [string,string,string];

export function rosterRows(people: RankPerson[], unique:ReadonlyMap<string,string>) {
  const credit = profileCredit(people,unique);
  return people.flatMap(({login}) => {
    const row = login && credit.get(login.toLowerCase());
    return login && row ? [[login,...row] as const] : [];
  });
}

function readPage(rows:unknown,[first,last]:Range) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 256) throw Error();
  const result = new Map<string,{path:string;credit:Credit}>();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 5) throw Error();
    const [login,id,records,rank,updates] = row;
    if (typeof login !== "string" || !/^[a-zA-Z0-9-]{1,39}$/.test(login) || !id ||
        ![id,records,rank,updates].every(n=>Number.isSafeInteger(n) && n>=0)) throw Error();
    const key = login.toLowerCase();
    if (key < first || key > last || result.has(key)) throw Error();
    const slug = /^u\d+$/i.test(login) ? "u"+id : login;
    result.set(key,{path:"/people/"+slug+"/",credit:[id,records,rank,updates]});
  }
  if (!result.has(first) || !result.has(last)) throw Error();
  return result;
}

export function rosterLookup(ranges:Range[], preview:Map<string,string>, notify:()=>void) {
  const credits = new Map<string,Credit>();
  const requested = new Set<string>();
  const queue:Range[] = [];
  let running = 0;
  async function load(range:Range) {
    const hash = range[2];
    try {
      const response = await fetch("/fleet/profiles/"+hash+".json",{
        credentials:"omit",redirect:"error",signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw Error();
      const page = readPage(await response.json(),range);
      for (const [key,row] of page) {
        preview.set(key,row.path);
        credits.set(key,row.credit);
      }
      notify();
    } catch {
      // Keep the published preview. A later roster refresh can retry.
      setTimeout(()=>requested.delete(hash),15000);
    } finally {
      running--;
      pump();
    }
  }
  function pump() {
    while (running < 4 && queue.length) {
      running++;
      void load(queue.shift()!);
    }
  }
  function request(key:string) {
    if (!key) return;
    let lo = 0, hi = ranges.length;
    while (lo < hi) {
      const mid = (lo+hi) >>> 1;
      if (ranges[mid]![1] < key) lo = mid + 1;
      else hi = mid;
    }
    const range = ranges[lo];
    if (!range || key < range[0] || requested.has(range[2]) || !/^[a-f0-9]{64}$/.test(range[2])) return;
    requested.add(range[2]);
    queue.push(range);
    pump();
  }
  return {
    profiles:{get(key:string) {
      if (!preview.has(key)) request(key);
      return preview.get(key);
    }},
    credits:{get(key:string) {
      if (!credits.has(key)) request(key);
      return credits.get(key);
    }},
  };
}

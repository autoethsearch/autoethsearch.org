// Lookup stays in a URL fragment. Never turn unrecognized fragments into links.
export function readRankQuery(hash: string) {
  const handle = /^#handle=([a-zA-Z0-9-]{1,39})$/.exec(hash)?.[1];
  if (handle) return {kind:"handle",value:handle} as const;
  const id = /^#account=([1-9][0-9]*)$/.exec(hash)?.[1];
  if (id && Number.isSafeInteger(Number(id))) return {kind:"account",value:id} as const;
  return null;
}

// A numeric GitHub handle is valid. Only an explicit # selects the ID.
export function accountFragment(value:string) {
  const fragment = value.startsWith("#") ? "#account=" + value.slice(1) : "#handle=" + value.replace(/^@/,"");
  return readRankQuery(fragment) ? fragment : null;
}

export function followPath(fragment:string) {
  const query = readRankQuery(fragment);
  if (!query) return null;
  return query.kind === "account" ? "/fleet/progress/" + fragment : "/fleet/#participant=" + query.value;
}

export interface RankPerson {
  id: number;
  login: string | null;
  records: number;
  observer: boolean;
  ambiguous?: boolean;
  overall?: number;
  updates?: number;
  reviews: Partial<Record<"all" | "30d" | "7d", [number, number, number]>>;
}

export function rankDirectory(rows: RankPerson[]) {
  const ids = new Map<string,RankPerson>();
  const handles = new Map<string,RankPerson | null>();
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!Array.isArray(rows)) throw Error("Invalid ranking directory");
  for (const person of rows) {
    const {id,login,records,observer,reviews} = person;
    if ((person.ambiguous !== undefined && person.ambiguous !== true) ||
        (person.overall !== undefined && (!count(person.overall) || !person.overall)) ||
        !count(id) || !id || ids.has(String(id)) || !count(records) || typeof observer !== "boolean" ||
        !reviews || typeof reviews !== "object" || Object.values(reviews).some(values =>
          !Array.isArray(values) || values.length !== 3 || !values.every(count))) throw Error("Invalid ranking entry");
    ids.set(String(id),person);
    if (login === null) continue;
    if (typeof login !== "string" || !/^[a-zA-Z0-9-]{1,39}$/.test(login)) throw Error("Invalid published handle");
    const key = login.toLowerCase();
    handles.set(key,person.ambiguous || handles.has(key) ? null : person);
  }
  return {ids,handles};
}

export function rankCredit(person: RankPerson, period: string | undefined, reviewer: boolean) {
  const n = person.records;
  const credit = n === 0 ? "No merged records credited yet." :
    "Credited on " + n + " merged " + (n === 1 ? "record" : "records") + " across all time.";
  if (!reviewer || (period !== "all" && period !== "30d" && period !== "7d")) return credit;
  const [decided,pending,excluded] = person.reviews[period] ?? [0,0,0];
  const window = period === "all" ? "all time" : period === "30d" ? "last 30 days" : "last 7 days";
  return credit + " Finding reviews (" + window + ") · " + decided + " decided · " + pending + " pending · " + excluded + " excluded.";
}

async function readFile(path:string) {
  const response = await fetch(path,{credentials:"omit",redirect:"error",signal:AbortSignal.timeout(5000)});
  if (!response.ok) throw Error("Published credit unavailable");
  return response.json();
}

type Query = NonNullable<ReturnType<typeof readRankQuery>>;
type Index = ReturnType<typeof rankDirectory>;
type Range = [string,string,string];

async function loadIndex(path:string, read:typeof readFile):Promise<Index | Record<Query["kind"],Range[]>> {
  const data = await read(path);
  if (Array.isArray(data)) return rankDirectory(data);
  for (const ranges of [data?.account,data?.handle]) {
    if (!Array.isArray(ranges) || !ranges.length || !ranges.every(r =>
      Array.isArray(r) && r.length === 3 && r.every(k=>typeof k === "string") &&
      r[0] <= r[1] && /^[a-f0-9]{64}$/.test(r[2]))) throw Error("Invalid directory index");
  }
  return {account:data.account,handle:data.handle};
}

// Requests contain only publication hashes. Share in-flight reads between
// searches, retry failures and bound the number of pages held in memory.
export function rankReader(path:string, read = readFile) {
  let index:ReturnType<typeof loadIndex> | undefined;
  const pages = new Map<string,Promise<Index>>();
  return async (query:Query) => {
    const root = await (index ??= loadIndex(path,read).catch(error => {
      index = undefined;
      throw error;
    }));
    if ("ids" in root) return root;
    const key = query.value.toLowerCase();
    const range = root[query.kind].find(([first,last]) => first <= key && key <= last);
    if (!range) return rankDirectory([]);
    const hash = range[2];
    const cached = pages.get(hash);
    if (cached) return cached;
    const result = read("/leaderboards/directory/"+hash+".json").then(rows => {
      if (!Array.isArray(rows) || !rows.length || rows.length > 256) throw Error("Invalid ranking page");
      return rankDirectory(rows);
    }).catch(error => {
      if (pages.get(hash) === result) pages.delete(hash);
      throw error;
    });
    if (pages.size >= 4) pages.delete(pages.keys().next().value!);
    pages.set(hash,result);
    return result;
  };
}

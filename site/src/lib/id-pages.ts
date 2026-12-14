import { createHash } from "node:crypto";

// Use JS string ordering in both the build and browser. Numeric ordering
// would disagree at the first increase in the length of an ID.
export function idPages<T>(rows:T[], key:(row:T)=>string, size:number) {
  const ranges:[string,string,string][] = [];
  const files = new Map<string,string>();
  if (!Number.isSafeInteger(size) || size < 1) throw Error("Invalid page size");
  if (rows.length <= size) return {inline:rows,ranges,files};
  const sorted = rows.slice().sort((a,b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  for (let i=0; i<sorted.length; i+=size) {
    const page = sorted.slice(i,i+size);
    const body = JSON.stringify(page);
    const hash = createHash("sha256").update(body).digest("hex");
    ranges.push([key(page[0]!),key(page.at(-1)!),hash]);
    files.set(hash,body);
  }
  return {inline:[],ranges,files};
}

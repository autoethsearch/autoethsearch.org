import { createHash } from "node:crypto";
import { idPages } from "./id-pages.ts";
import type { RankPerson } from "./rank-lookup.ts";

// Keep the small-directory format. Larger publications share a single
// content-addressed index across all periods, boards and progress bookmarks.
export function rankFiles(people: RankPerson[]) {
  const files = new Map<string,string>();
  let body: string;
  if (people.length <= 512) {
    body = JSON.stringify(people);
  } else {
    const seen = new Set<string>(), repeated = new Set<string>();
    for (const {login} of people) {
      if (!login) continue;
      const key = login.toLowerCase();
      if (seen.has(key)) repeated.add(key);
      seen.add(key);
    }
    const rows = people.map(p => p.login && repeated.has(p.login.toLowerCase()) ? {...p,ambiguous:true} : p);
    // Balance the final group, including when a publication just grew past a boundary.
    const size = Math.ceil(rows.length / Math.ceil(rows.length / 256));
    const accounts = idPages(rows,p=>String(p.id),size);
    const handles = idPages(rows,p=>p.login?.toLowerCase() ?? "",size);
    for (const page of [accounts,handles]) {
      for (const [hash,data] of page.files) files.set(hash,data);
    }
    body = JSON.stringify({account:accounts.ranges,handle:handles.ranges});
  }
  const hash = createHash("sha256").update(body).digest("hex");
  files.set(hash,body);
  return {hash,files};
}

import { rankReader } from "./rank-lookup.ts";
import { retryAfter, retryTime } from "./retry-after.ts";

// Refresh only on request. Do not mix a new timestamp with a stale index
// or a page from an earlier build while a publication is rolling out.
export function creditRefresh(baseline:string) {
  let retryAt = 0;
  async function get(path:string) {
    const response = await fetch(path,{credentials:"omit",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(6000)});
    if (!response.ok) {
      retryAt = retryAfter(response);
      throw Error("Publication unavailable");
    }
    return response;
  }
  async function verified(path:string) {
    const bytes = await (await get(path)).arrayBuffer();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
      b => b.toString(16).padStart(2,"0")).join("");
    if (path !== "/leaderboards/directory/"+hash+".json") throw Error("Directory changed");
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  return async (id:string, previous:number, directory:string) => {
    const delayed = () => ({message:"Retry after "+retryTime(retryAt)+"."});
    if (Date.now() < retryAt) return delayed();
    try {
      const manifest = await (await get("/data/content-manifest.json")).json();
      if (manifest.schema !== "sphincs-content-manifest/1" || manifest.baseline !== baseline ||
          (manifest.points_ledger_reported !== undefined && typeof manifest.points_ledger_reported !== "boolean") ||
          typeof manifest.generated_from_snapshot !== "string" ||
          typeof manifest.rank_directory_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(manifest.rank_directory_sha256))
        return {message:"Publication changed or unavailable. Reload the page to check."};
      const at = Date.parse(manifest.generated_from_snapshot);
      const path = "/leaderboards/directory/"+manifest.rank_directory_sha256+".json";
      if (!Number.isFinite(at) || at <= 0 || at > Date.now()+60000 || at < previous || (at === previous && path !== directory))
        return {message:"Couldn’t confirm the latest publication. Try again later."};
      if (at === previous) return {message:"No newer ranking snapshot found."};
      const result = await rankReader(path,verified)({kind:"account",value:id});
      // Publications before the availability flag used the complete snapshot.
      const ledgerReported = manifest.points_ledger_reported !== false;
      return {at, path, ledgerReported, person:result.ids.get(id), message:ledgerReported
        ? "Checked a newer ranking snapshot." : "Updated merged credit. Points are unavailable in this publication."};
    } catch {
      return Date.now() < retryAt ? delayed() : {message:"Couldn’t refresh published credit. Try again later."};
    }
  };
}

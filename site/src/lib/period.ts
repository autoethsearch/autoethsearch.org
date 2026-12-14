import { utc } from "./format.ts";

const day = new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"short",timeZone:"UTC"});
export const anchor = (at:string) => "starts-" + at.slice(0,13);
export const pageSize = 50;
export const periodKey = (at:string,page:number) => at.slice(0,13) + "-" + page;
export const periodUrl = (at:string,page=1) => "/fleet/starts/" + periodKey(at,page) + "/";

export function range(at:string, snapshot:string) {
  const end = Date.parse(at) + 4 * 3_600_000;
  const to = end > Date.parse(snapshot) ? utc(snapshot).text.slice(11,16)
    : new Date(end).getUTCHours() === 0 ? "24:00" : utc(end).text.slice(11,16);
  return day.format(new Date(at)) + " · " + at.slice(11,16) + "–" + to + " UTC";
}

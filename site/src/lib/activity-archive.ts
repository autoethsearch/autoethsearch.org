import { createHash } from "node:crypto";
import { activityArchiveLabels } from "./activity-baseline.ts";
import { activity, followUpTasks, nodeIndex, OBJECT_TYPES, repo, snapshot, type ActivityItem } from "./data.ts";
import { byAccount } from "./account-index.ts";
import { reviewFeeds } from "./review-feeds.ts";
import { reviewUpdates } from "./review-events.ts";
import { utc } from "./format.ts";

export const archiveLabels = activityArchiveLabels(
  repo.baselineCurrent, nodeIndex.values(), followUpTasks.byTask.values(), snapshot.leases,
);

export const pageSize = 250;
export const activityPath = (scope:string,page:number) => /^reviews\/u[0-9]+$/.test(scope)
  ? "/activity/"+scope+"/" + (page === 1 ? "" : page + "/")
  : /^u[0-9]+$/.test(scope)
  ? "/activity/people/" + scope + "/" + (page === 1 ? "" : page + "/")
  : page === 1
  ? (scope === "all" ? "/activity/" : "/activity/" + scope + "/")
  : "/activity/archive/" + scope + "/" + page + "/";

export function searchText(item:ActivityItem) {
  return [utc(item.at).text,item.actor,item.action,item.object,archiveLabels.get(item.object),item.detail,
    ...(item.coauthors?.length ? ["Coauthors",...item.coauthors.map(a=>a.name)] : [])]
    .filter(Boolean).join(" ").toLowerCase();
}

// One search file per multi-page scope, fetched only on the first search.
// Its contents come from the same public fields as the activity table.
function archive(scope:string,items:ActivityItem[]) {
  const pages = Math.ceil(items.length/pageSize);
  const body = pages > 1 ? JSON.stringify(items.map(searchText)) : "";
  const hash = body ? createHash("sha256").update(body).digest("hex").slice(0,20) : "";
  return {scope,items,pages,body,hash};
}
export const archives = ["all",...Object.keys(OBJECT_TYPES)].map(scope =>
  archive(scope,scope === "all" ? activity : activity.filter(item => item.objectType === scope)));

// Index explicit actors and credited coauthors once. A name in event text,
// a shared login or a system action on someone's task doesn't identify them.
const eventsByAccount = byAccount(activity,item =>
  [item.actorId,...(item.coauthors ?? []).map(a => a.id)]
    .filter((id):id is number => id !== null && Number.isSafeInteger(id) && id > 0));
export const personalArchives = new Map(Array.from(eventsByAccount,([id,items]) =>
  [id,archive("u"+id,items)] as const));
export function personalFeed(id:number,login:string) {
  return {href:"/activity/people/u"+id+".xml",title:"Public activity for "+login};
}

export const finderArchives = new Map([...reviewFeeds].filter(([key]) => /^u[0-9]+$/.test(key))
  .map(([key,feed]) => [key,archive("reviews/"+key,reviewUpdates(feed.items))] as const));

import { activity, buildNow, designations, findings, loginOf } from "./data.ts";
import { reviewSubscriptions } from "./review-events.ts";

const { bySubject, byFinder } = reviewSubscriptions(findings,activity,buildNow.getTime(),designations);
const href = (key:string) => "/activity/reviews/"+key+".xml";
export const reviewFeeds = new Map([
  ...Array.from(bySubject,([id,items]) => [id,{
    href:href(id),title:"Review updates for "+id,page:"/findings/"+id+"/",items,
  }] as const),
  ...Array.from(byFinder,([id,items]) => ["u"+id,{
    href:href("u"+id),title:"Reviews of findings by "+loginOf(id),page:"/activity/reviews/u"+id+"/",items,
  }] as const),
]);

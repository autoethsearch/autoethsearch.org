import type { APIRoute, GetStaticPaths } from "astro";
import { activityPath, personalArchives, personalFeed } from "../../../lib/activity-archive.ts";
import { atomFeed } from "../../../lib/atom.ts";
import { loginOf } from "../../../lib/data.ts";

export const getStaticPaths:GetStaticPaths = () =>
  [...personalArchives.values()].map(({scope}) => ({params:{account:scope}}));
export const GET:APIRoute = ({params}) => {
  const id = Number(params.account!.slice(1));
  const {scope,items} = personalArchives.get(id)!;
  const {href,title} = personalFeed(id,loginOf(id));
  return atomFeed(title,href,items,activityPath(scope,1));
};

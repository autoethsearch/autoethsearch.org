import type { APIRoute, GetStaticPaths } from "astro";
import { reviewFeeds } from "../../../lib/review-feeds.ts";
import { atomFeed } from "../../../lib/atom.ts";

export const getStaticPaths:GetStaticPaths = () => [...reviewFeeds.keys()].map(key => ({params:{key}}));
export const GET:APIRoute = ({params}) => {
  const {title,href,items,page} = reviewFeeds.get(params.key!)!;
  return atomFeed(title,href,items,page);
};

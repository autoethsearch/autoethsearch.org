import type { APIRoute, GetStaticPaths } from "astro";
import { archives, finderArchives, personalArchives } from "../../../lib/activity-archive.ts";

// All events may belong to a single type, giving both scopes the same hash.
const files = new Map([...archives,...personalArchives.values(),...finderArchives.values()].filter(a=>a.hash).map(a=>[a.hash,a.body]));
export const getStaticPaths:GetStaticPaths = () => [...files.keys()].map(hash=>({params:{hash}}));
export const GET:APIRoute = ({params}) => new Response(files.get(params.hash!),{headers:{"content-type":"application/json"}});

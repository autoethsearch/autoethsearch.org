import type { APIRoute, GetStaticPaths } from "astro";
import { rosterPages } from "../../../lib/roster-directory.ts";

export const getStaticPaths: GetStaticPaths = () => [...rosterPages.files.keys()].map(hash => ({params:{hash}}));
export const GET: APIRoute = ({params}) => new Response(rosterPages.files.get(params.hash!),{headers:{"content-type":"application/json"}});

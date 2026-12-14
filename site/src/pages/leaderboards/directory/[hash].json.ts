import type { APIRoute, GetStaticPaths } from "astro";
import { directoryFiles } from "../../../lib/rank-directory.ts";

export const getStaticPaths: GetStaticPaths = () => [...directoryFiles.keys()].map(hash => ({params:{hash}}));
export const GET: APIRoute = ({params}) => new Response(directoryFiles.get(params.hash!), {headers:{"content-type":"application/json"}});

import type { APIRoute, GetStaticPaths } from "astro";
import { records } from "../../../lib/preflight-records.ts";

export const getStaticPaths: GetStaticPaths = () => [...records.files.keys()].map(hash => ({params:{hash}}));
export const GET: APIRoute = ({params}) => new Response(records.files.get(params.hash!), {headers:{"content-type":"application/json"}});

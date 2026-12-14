import type { APIRoute, GetStaticPaths } from "astro";
import { startBody, startHash } from "../../../../lib/start-index.ts";
import { recentStarts } from "../../../../lib/data.ts";

export const getStaticPaths:GetStaticPaths = () => recentStarts?.starts ? [{params:{hash:startHash}}] : [];
export const GET:APIRoute = () => new Response(startBody,{headers:{"content-type":"application/json"}});

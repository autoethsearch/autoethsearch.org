import type { APIRoute, GetStaticPaths } from "astro";
import { external, publicationHash, publicationIndex } from "../../../lib/map-publications.ts";

export const getStaticPaths: GetStaticPaths = () => external ? [{ params:{hash:publicationHash} }] : [];
export const GET: APIRoute = () => new Response(publicationIndex,{headers:{"content-type":"application/json"}});

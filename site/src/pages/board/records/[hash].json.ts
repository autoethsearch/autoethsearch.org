import type { APIRoute, GetStaticPaths } from "astro";
import { claims, definitions, questions } from "../../../lib/live-task-pages.ts";

const files = new Map([...claims.files,...definitions.files,...questions.files]);
export const getStaticPaths: GetStaticPaths = () => [...files.keys()].map(hash => ({params:{hash}}));
export const GET: APIRoute = ({params}) => new Response(files.get(params.hash!),{headers:{"content-type":"application/json"}});

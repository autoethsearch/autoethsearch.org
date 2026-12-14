import type { APIRoute, GetStaticPaths } from "astro";
import { profileTasks, profileTasksHash } from "../../../lib/profile-data.ts";

export const getStaticPaths: GetStaticPaths = () => [{ params: { hash:profileTasksHash } }];
export const GET: APIRoute = () => new Response(profileTasks, {headers:{"content-type":"application/json"}});

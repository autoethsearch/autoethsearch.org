import type { APIRoute } from "astro";
import { agenda } from "../../lib/research-agenda.ts";

export const GET: APIRoute = () => Response.json(agenda);

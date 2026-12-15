import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { APIRoute } from "astro";
import { REPO_ROOT } from "../../lib/config.ts";
import { textResponse } from "../../lib/protocol-response.ts";

// Serve the reviewed source verbatim. Only an approved protocol can authorize its use.
export const GET: APIRoute = () => textResponse(readFileSync(join(REPO_ROOT, "scripts/participant/session-1.2.7.py"), "utf8"));

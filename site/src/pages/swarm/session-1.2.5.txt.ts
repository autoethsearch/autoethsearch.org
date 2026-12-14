import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { APIRoute } from "astro";
import { REPO_ROOT } from "../../lib/config.ts";
import { textResponse } from "../../lib/protocol-response.ts";
import { sessionForSetup } from "../../lib/setup.ts";

export const GET: APIRoute = () => textResponse(sessionForSetup(readFileSync(join(REPO_ROOT, "scripts/participant/session.py"), "utf8"), "1.2.5"));

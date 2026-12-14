import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { APIRoute } from "astro";
import { REPO_ROOT } from "../../lib/config.ts";
import { textResponse } from "../../lib/protocol-response.ts";

export const GET: APIRoute = () => textResponse(readFileSync(join(REPO_ROOT, "site/public/install.sh"), "utf8"));

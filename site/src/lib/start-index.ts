import { createHash } from "node:crypto";
import { loginOf, recentStarts, taskTitles } from "./data.ts";
import { startIndex } from "./start-search.ts";

export const startBody = JSON.stringify(startIndex(recentStarts?.blocks ?? [],loginOf,taskTitles));
export const startHash = createHash("sha256").update(startBody).digest("hex");

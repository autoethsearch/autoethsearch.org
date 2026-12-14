import { findings, followUps, nodeIndex, snapshot } from "./data.ts";
import { idPages } from "./id-pages.ts";
import { publicReviewFindings } from "./review-tasks.ts";

// The MCP corpus can be newer than the static site. Only offer navigation
// for IDs with a public page in this build. Never copy a tool-supplied URL.
const published = new Set(publicReviewFindings(findings,snapshot.intake).map(f => f.id));
const routes = new Map<string,string>();
for (const [id,node] of nodeIndex) {
  if (!/^[\w-]+$/.test(id)) continue;
  const subject = String(node.data.subject ?? "");
  if (subject.startsWith("FND-") && !published.has(subject)) continue;
  if (id.startsWith("FND-") && !published.has(id)) continue;
  routes.set(id, id.startsWith("FND-") ? "findings" : id.startsWith("LEAD-") ? "leads" : "node");
}
for (const item of followUps) if (routes.has(item.source)) routes.set(item.id,"leads");
export const records = idPages([...routes],row => row[0],512);

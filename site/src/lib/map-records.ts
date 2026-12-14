import { questions } from "./assessment.ts";
import { activeBaselinePins, nodeIndex, outcomes, tasks, type NodeEntry } from "./data.ts";
import { source } from "./scheme.ts";

export const mapTopics = questions.map(q => {
  const task = tasks.find(t => t.id === q.id && t.data?.baseline === "R1");
  const files = [...new Set(task?.data?.pins?.map(p => p.path))].filter(path => source(path) !== "/baseline/");
  return { ...q, task, files };
});
export const mapFiles = [...new Set(mapTopics.flatMap(t => t.files))].sort();
export const mapUrl = (key:string) => "/fleet/?focus=" + encodeURIComponent(key) + "#map";

const topicIds = new Set(questions.map(q => q.id));
const pins = new Map(activeBaselinePins().map(p => [p.data.id,p.data]));
const byKey = new Map<string, NodeEntry[]>();
const byRecord = new Map<string, string[]>();

// An explicit task attribution and a matching file citation are different relationships.
// Never infer that citing one file addresses every question which uses it.
for (const node of nodeIndex.values()) {
  if (node.data.baseline !== "R1" || !["coverage","graveyard","finding"].includes(node.type)) continue;
  if (node.type === "finding") {
    const outcome = outcomes.get(node.id);
    if (!outcome || ["withdrawn","redacted","intake","intake-rejected"].includes(outcome.state)) continue;
  }
  const task = node.type === "graveyard" ? node.data.subject : node.data.task;
  const keys = new Set<string>();
  if (typeof task === "string" && topicIds.has(task)) keys.add(task);
  if (Array.isArray(node.data.pins)) for (const p of node.data.pins) {
    const pin = pins.get(p?.pin);
    if (pin?.baseline === "R1" && pin.repo === "ethereum/lean-sphincs" && mapFiles.includes(p.path) &&
        typeof p.blob === "string" && pin.paths?.[p.path] === p.blob) keys.add(p.path);
  }
  byRecord.set(node.id,[...keys]);
  for (const key of keys) {
    const list = byKey.get(key) ?? [];
    list.push(node);
    byKey.set(key,list);
  }
}
for (const rows of byKey.values()) rows.sort((a,b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id));
export const recordsFor = (key:string) => byKey.get(key) ?? [];
export const focusesFor = (id:string) => topicIds.has(id) ? [id] : byRecord.get(id) ?? [];

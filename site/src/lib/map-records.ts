import type { PinRef } from "@sphincs/checker";
import { questions } from "./assessment.ts";
import { activeBaselinePins, findings, nodeIndex, outcomes, repo, tasks, type NodeEntry } from "./data.ts";
import { reviewGap } from "./review-basis.ts";
import { source } from "./scheme.ts";

const pins = new Map(activeBaselinePins().map(p => [p.data.id,p.data]));
function matchesRevision(ref:PinRef) {
  const pin = pins.get(ref?.pin);
  return pin?.baseline === repo.baselineCurrent && pin.repo === "ethereum/lean-sphincs" &&
    typeof ref.blob === "string" && pin.paths?.[ref.path] === ref.blob &&
    source(ref.path) === `https://github.com/${pin.repo}/blob/${pin.commit}/${ref.path}`;
}

export const mapTopics = questions.map((q,i) => {
  const task = tasks.find(t => t.id === q.id && t.data?.baseline === repo.baselineCurrent);
  const files = [...new Set(task?.data?.pins?.filter(matchesRevision).map(p => p.path))];
  const group = i < 5 ? "scheme" : i === 8 || i >= 11 ? "evm" : "proof";
  return { ...q, task, files, group };
});
export const mapFiles = [...new Set(mapTopics.flatMap(t => t.files))].sort();
export const fileGroup = (file:string) => file.startsWith("evm/") ? "evm" :
  /^formal\/(Proof|Model|Statements|Axioms|SECURITY)/.test(file) ? "proof" : "scheme";
export const mapUrl = (key:string, evidence?:string) => "/fleet/?focus=" + encodeURIComponent(key) +
  (evidence && byRecord.get(evidence)?.includes(key) ? "&evidence="+encodeURIComponent(evidence) : "") + "#map";

const topicIds = new Set(questions.map(q => q.id));
const byKey = new Map<string, NodeEntry[]>();
const byRecord = new Map<string, string[]>();

// An explicit task attribution and a matching file citation are different relationships.
// Never infer that citing one file addresses every question which uses it.
for (const node of nodeIndex.values()) {
  if (node.data.baseline !== repo.baselineCurrent || !["coverage","graveyard","finding"].includes(node.type)) continue;
  if (node.type === "finding") {
    const outcome = outcomes.get(node.id);
    if (!outcome || ["withdrawn","redacted","intake","intake-rejected"].includes(outcome.state)) continue;
  }
  const task = node.type === "graveyard" ? node.data.subject : node.data.task;
  const keys = new Set<string>();
  if (typeof task === "string" && topicIds.has(task)) keys.add(task);
  if (Array.isArray(node.data.pins)) for (const p of node.data.pins) {
    if (mapFiles.includes(p?.path) && matchesRevision(p)) keys.add(p.path);
  }
  byRecord.set(node.id,[...keys]);
  for (const key of keys) {
    const list = byKey.get(key) ?? [];
    list.push(node);
    byKey.set(key,list);
  }
}
for (const rows of byKey.values()) rows.sort((a,b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id));
// Include only records already eligible for this map. A person's citation
// never gives them credit for the other questions that use the same file.
export const mappedRecords = [...byRecord.keys()].filter(id => byRecord.get(id)!.length)
  .map(id => nodeIndex.get(id)!)
  .sort((a,b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id));
export const authorRecords = new Map<number, number[]>();
mappedRecords.forEach((node,index) => {
  for (const id of new Set(node.authors)) {
    const indices = authorRecords.get(id) ?? [];
    indices.push(index);
    authorRecords.set(id,indices);
  }
});
export const authorMapUrl = (id:number) => "/fleet/?author=u" + id + "#map";
export const recordsFor = (key:string) => byKey.get(key) ?? [];
// A file can be in several tasks. A link counts only records explicitly credited
// to this task that also cite the pinned version of this particular file.
export function connectionRecords(task:string, file:string) {
  if (!mapTopics.some(t => t.id === task && t.files.includes(file))) return [];
  return recordsFor(task).filter(node => byRecord.get(node.id)?.includes(file));
}
export const focusesFor = (id:string) => topicIds.has(id) ? [id] : byRecord.get(id) ?? [];

const labels = new Map(findings.filter(f => f.source === "repo").map(f =>
  [f.id, "Finding · " + (reviewGap(f) ?? f.state.replaceAll("-"," "))]));
export function mapRecordLabel(node:NodeEntry) {
  return labels.get(node.id) ?? (node.type === "coverage" ? "Coverage note" : "Graveyard");
}

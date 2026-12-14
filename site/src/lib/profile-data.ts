import { byAccount } from "./account-index.ts";
import { findings, hrefFor, nodeIndex, repo, sha256, snapshot, tasks } from "./data.ts";
import { mapTopics } from "./map-records.ts";

// Shared by all profile routes, including the numeric redirect aliases.
export const authored = byAccount(findings,f => f.authors);
export const reviews = byAccount([
  ...repo.findings.flatMap(b => b.reviews.map(r => ({r,subject:b.finding.data.id,finding:true}))),
  ...repo.reviews.map(r => ({r,subject:r.data.subject,finding:false})),
], ({r}) => r.data.authors ?? []);
const nodes = [...nodeIndex.values()];
export const work = byAccount(nodes.filter(n => !/^(FND|REV)-/.test(n.id)), n => n.authors);
export const questions = byAccount(nodes, n => typeof n.data.asker === "number" ? n.data.asker : []);
export const throughput = new Map(snapshot.people.map(p => [p.id,p.throughput]));
export const bios = new Map(repo.people.map(f => [f.path.split("/").pop(),f]));

const topics = new Set(mapTopics.filter(t => t.task).map(t => t.id));
// One shared asset per publication. No holder or occupancy data. The browser
// builds links from validated IDs and these two availability flags.
export const profileTasks = JSON.stringify(tasks
  .filter(t => /^(?:TASK-\d+|unsolicited-finding)$/.test(t.id))
  .map(t => [t.id, t.title, hrefFor(t.id) === "/node/" + t.id + "/", topics.has(t.id)]));
export const profileTasksHash = sha256(profileTasks);

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isValidId, lintContent } from "@sphincs/checker";
import { CONTENT_ROOT } from "./config.ts";
import { questionsFor, seedTask } from "./assessment.ts";
import { buildNow, designationFor, findings, hrefFor, nodeIndex, policy, repo, type NodeEntry } from "./data.ts";
import { plural } from "./format.ts";
import { automaticWindow, reviewBasis, severitySupport, voteSummary } from "./review-basis.ts";

export const sections = {
  all: "All updates",
  coverage: "Coverage notes",
  graveyard: "Null results",
  finding: "Accepted findings",
};
export type Section = keyof typeof sections;
export const labels = { coverage: "Coverage note", graveyard: "Null result", finding: "Accepted finding" };
type Kind = keyof typeof labels;

export function newsKind(node: Pick<NodeEntry,"type" | "data">, current: string, state?: string): Kind | null {
  if (node.data.baseline !== undefined && node.data.baseline !== current) return null;
  if (node.type === "coverage") return "coverage";
  if (node.type === "graveyard" && node.data.kind === "null-result") return "graveyard";
  if (node.type === "finding" && state === "accepted") return "finding";
  return null;
}

// Editorial scope only. A maintainer can hold a record by ID in a platform PR.
// This never changes the research record, review outcome, or board history.
const newsHolds: ReadonlySet<string> = new Set<string>();
export function canPromote(id: string, raw: string, holds = newsHolds): boolean {
  return !holds.has(id) && lintContent(raw, id, policy.contentLint).length === 0;
}

// Use site-owned subject labels. Never derive a headline from an author's
// title, abstract, tool name, finding claim or a task's free-form fields.
const subjects = [
  "Do the published sizes and limits match the Lean specification?", "Byte encodings", "FORS reconstruction", "WOTS+C chains",
  "Hypertree layers", "Signature size", "How do retries and failed signing requests count toward the limit?", "The permutation model",
  "Scope of the security statement", "The correctness statement", "Proof inventory", "Lean vector tests",
  "Python signing and the Lean model", "Python test coverage", "Solidity and Lean verification",
  "Foundry test coverage", "Which gas costs come from execution and which from transaction data?", "EVM verifier generation",
  "Generator parameters", "Which generated files do the consistency checks cover?",
];
const topics = new Map<string, Map<string,string>>();
function topicsFor(baseline: string) {
  const cached = topics.get(baseline);
  if (cached) return cached;
  const names = new Map(subjects.map((title,i) => [seedTask(baseline,i+1),title]));
  for (const q of questionsFor(baseline)) names.set(q.id,q.title);
  names.set(seedTask(baseline,101),"Can leanSPHINCS sign Ethereum transactions?");
  topics.set(baseline,names);
  return names;
}

export function topicFor(node: Pick<NodeEntry,"type" | "data">): string {
  const task = node.type === "graveyard" ? node.data.subject : node.data.task;
  if (task === "COD-gas-r2" && node.data.baseline === "R2") return "Gas costs for Solidity verification";
  if (typeof task === "string" && isValidId(task,"task")) {
    const baseline = node.data.baseline;
    const title = typeof baseline === "string" && /^R[1-9]\d*$/.test(baseline) ? topicsFor(baseline).get(task) : undefined;
    return title ?? "Review of " + task;
  }
  return "leanSPHINCS review";
}

const descriptions = {
  coverage: "This note records what a contributor checked. The broader question may still be open.",
  graveyard: "A contributor reported no finding from this investigation. Other approaches may give different results.",
  finding: "See the decision for scope, evidence and objections.",
};

// Only publish an editorial summary alongside the exact report it describes.
// A correction falls back to the neutral result description until edited again.
const highlights = new Map([
  ["GRV-000011", {
    digest: "f7c51f7560c97f7518a706af69c5ca288622433c44ca06f8902495ec81133a60",
    summary: "The reviewer reproduced the Solidity verifier source from the generator. The project records a hash of the source, but the reviewer found no bytecode hash to compare with the compiled result.",
  }],
]);

// Source and votes come from the current derived outcome, never the submitted prose.
const byId = new Map(findings.filter(f => f.source === "repo").map(f => [f.id, f]));
function decisionFor(id: string) {
  const f = byId.get(id);
  if (!f?.outcome || f.uncertainReviewLink || f.state !== "accepted") return null;
  const basis = reviewBasis(f);
  const votes = voteSummary(f);
  if (!basis || !votes) return null;
  const support = severitySupport(f);
  const window = automaticWindow(f,policy.quorum.appeal_window_days ?? 14,buildNow);
  const assessment = basis.source === "automatic" ? designationFor(id) : undefined;
  return {
    ...basis, count: plural(votes.count, "counted reviewer"),
    votes:votes.label, support:support && support.count !== f.outcome.support ? support.label : null,
    cutoff:window?.cutoff, timing:window?.timing,
    dates: [
      ...f.outcome.reviews.filter(r => r.counted).map(r => r.created),
      basis.source === "automatic" ? f.outcome.designation?.at : undefined,
      assessment?.status === "confirmed" ? assessment.confirmed_at : undefined,
      basis.source === "maintainer" ? f.bundle?.decisions.find(d => d.data.id === basis.anchor)?.data.created : undefined,
    ],
  };
}

const milestones: {
  baseline: string;
  node: NodeEntry; kind: Kind; url: string; date: string; label: string; decision: ReturnType<typeof decisionFor>;
}[] = [];
for (const node of nodeIndex.values()) {
  // An archive is a separate edition. Never fold older work into the current feed.
  const baseline = node.data.baseline === undefined ? repo.baselineCurrent : node.data.baseline;
  if (typeof baseline !== "string") continue;
  if (baseline !== repo.baselineCurrent) {
    if (!/^R(0|[1-9]\d*)$/.test(baseline)) continue;
    if (Number(baseline.slice(1)) >= Number(repo.baselineCurrent.slice(1))) continue;
  }
  const kind = newsKind(node, baseline, byId.get(node.id)?.state);
  if (!kind || !isValidId(node.id,kind) || !node.authors.length) continue;
  const url = hrefFor(node.id);
  const created = Date.parse(node.created);
  if (!url || !Number.isFinite(created) || created > buildNow.getTime()) continue;
  const decision = kind === "finding" ? decisionFor(node.id) : null;
  if (kind === "finding" && !decision) continue;
  const label = decision ? labels[kind] + " · " + decision.label : labels[kind];
  milestones.push({baseline, node, kind, url, label, decision, date:new Date(created).toISOString().slice(0,10)});
}
milestones.sort((a,b) => b.date.localeCompare(a.date) || b.node.id.localeCompare(a.node.id));

export const recordMilestones = milestones.filter(m => m.baseline === repo.baselineCurrent);

// Recheck the record in this build. A PR label can be stale or about another file.
const publications = milestones.flatMap(({baseline,node,kind,url,date,label,decision}) => {
  const raw = readFileSync(join(CONTENT_ROOT,node.path),"utf8");
  if (!canPromote(node.id,raw)) return [];
  const highlight = highlights.get(node.id);
  const summary = highlight && highlight.digest === createHash("sha256").update(raw).digest("hex")
    ? highlight.summary : descriptions[kind];
  // Keep the original publication order while Atom reflects later decisions and votes.
  let latest = Date.parse(date);
  for (const value of [node.data.updated, ...(decision?.dates ?? [])]) {
    const time = Date.parse(String(value));
    if (time > latest && time <= buildNow.getTime()) latest = time;
  }
  const at = new Date(latest).toISOString();
  return [{baseline,id:node.id, authors:node.authors, kind, url, date, at, label,
    evidence:decision ? {href:url + "#" + decision.anchor, count:decision.count,
      votes:decision.votes, support:decision.support, cutoff:decision.cutoff, timing:decision.timing} : null,
    title:topicFor(node), summary}];
});

export const stories = publications.filter(s => s.baseline === repo.baselineCurrent);
function bySection(items: typeof stories) {
  return (Object.keys(sections) as Section[]).map(section => ({
    section, title: sections[section], items: section === "all" ? items : items.filter(s => s.kind === section),
  }));
}
export const editions = bySection(stories);
export const archives = [...new Set(publications.map(s => s.baseline))]
  .filter(b => b !== repo.baselineCurrent)
  .sort((a,b) => Number(b.slice(1)) - Number(a.slice(1)))
  .map(baseline => ({ baseline, editions: bySection(publications.filter(s => s.baseline === baseline)) }));

export const pageSize = 12;
export const newsPath = (section: Section, page = 1, archive?: string) =>
  "/news/" + (archive ? "archive/" + archive.toLowerCase() + "/" : "") +
  (section === "all" ? "" : section + "/") + (page > 1 ? page + "/" : "");

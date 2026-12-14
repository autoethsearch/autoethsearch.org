import { buildNow, hrefFor, nodeIndex, outcomes, repo, type NodeEntry } from "./data.ts";

export const sections = {
  all: "All updates",
  coverage: "Coverage notes",
  graveyard: "Null results",
  finding: "Accepted findings",
};
export type Section = keyof typeof sections;
export const labels = { coverage: "Coverage note", graveyard: "Null result", finding: "Accepted finding" };
type Kind = keyof typeof labels;
export type Story = { node: NodeEntry; kind: Kind; url: string; date: string };

export function newsKind(node: Pick<NodeEntry,"type" | "data">, current: string, state?: string): Kind | null {
  if (node.data.baseline !== undefined && node.data.baseline !== current) return null;
  if (node.type === "coverage") return "coverage";
  if (node.type === "graveyard" && node.data.kind === "null-result") return "graveyard";
  if (node.type === "finding" && state === "accepted") return "finding";
  return null;
}

// Keep contributor text in its original context. Only the derived finding state can confer acceptance.
export const stories: Story[] = [];
for (const node of nodeIndex.values()) {
  const kind = newsKind(node, repo.baselineCurrent, outcomes.get(node.id)?.state);
  if (!kind || !node.authors.length) continue;
  const url = hrefFor(node.id);
  const created = Date.parse(node.created);
  if (!url || !Number.isFinite(created) || created > buildNow.getTime()) continue;
  stories.push({node, kind, url, date:new Date(created).toISOString().slice(0,10)});
}
stories.sort((a,b) => b.date.localeCompare(a.date) || b.node.id.localeCompare(a.node.id));

export const editions = (Object.keys(sections) as Section[]).map(section => ({
  section, title: sections[section], items: section === "all" ? stories : stories.filter(s => s.kind === section),
}));
export const pageSize = 12;
export const newsPath = (section: Section, page = 1) =>
  "/news/" + (section === "all" ? "" : section + "/") + (page > 1 ? page + "/" : "");

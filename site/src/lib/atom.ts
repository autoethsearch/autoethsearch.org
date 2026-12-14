import type { ActivityItem } from "./data.ts";
import { hrefFor, snapshotTime } from "./data.ts";
import { config } from "./config.ts";

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const iso = (s: string) => {
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : "1970-01-01T00:00:00.000Z";
};

/** Atom 1.0 feed. All values are escaped as text; no contributor HTML is embedded. */
export function atomFeed(title: string, selfPath: string, items: ActivityItem[], pagePath = "/activity/"): Response {
  const origin = config.siteOrigin;
  // Activity pages retain event order. Subscribers also need later decisions
  // on older findings, even when creation falls outside the latest 200.
  const sorted = items.map(item => ({item, changed:iso(item.updated ?? item.at)}))
    .sort((a,b) => b.changed.localeCompare(a.changed));
  const updated = sorted[0]?.changed ?? iso(snapshotTime);
  const entries = sorted.slice(0, 200).map(({item:i,changed}) => {
    const link = `${origin}${hrefFor(i.subject ?? i.object) ?? pagePath}${i.anchor ? "#" + i.anchor : ""}`;
    const text = `${i.actor} ${i.action} ${i.object}${i.detail ? ` (${i.detail})` : ""}`;
    return `  <entry>
    <id>tag:${new URL(origin).host},2026:activity:${encodeURIComponent(i.eventId)}</id>
    <title>${esc(text)}</title>
    <published>${iso(i.at)}</published>
    <updated>${changed}</updated>
    ${[i.actor,...(i.coauthors ?? []).map(a => a.name)].map(name => `<author><name>${esc(name)}</name></author>`).join("\n    ")}
    <link href="${esc(link)}"/>
    <summary type="text">${esc(text)}</summary>
  </entry>`;
  });
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${esc(title)}</title>
  <id>${esc(origin + selfPath)}</id>
  <link rel="self" href="${esc(origin + selfPath)}"/>
  <link href="${esc(origin + pagePath)}"/>
  <updated>${updated}</updated>
${entries.join("\n")}
</feed>
`;
  return new Response(xml, { headers: { "content-type": "application/atom+xml; charset=utf-8" } });
}

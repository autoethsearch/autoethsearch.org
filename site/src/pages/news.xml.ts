import type { APIRoute } from "astro";
import { config } from "../lib/config.ts";
import { loginOf, snapshotTime } from "../lib/data.ts";
import { labels, stories } from "../lib/news.ts";
import { esc } from "../lib/atom.ts";

// A record's permanent URL is its identity, independent of order or the number of newer records.
export const GET: APIRoute = () => {
  const origin = esc(config.siteOrigin);
  const items = stories.slice(0,200).map(({node,kind,url,date}) => {
    const updated = String(node.data.updated ?? date);
    const at = Number.isFinite(Date.parse(updated)) ? new Date(updated).toISOString() : new Date(date).toISOString();
    const id = origin + esc(url);
    return { at, xml: `<entry>
  <id>${id}</id><link href="${id}"/>
  <title>${labels[kind]} · ${esc(node.title)}</title>
  <updated>${at}</updated>
  ${node.authors.map(a=>"<author><name>"+esc(loginOf(a))+"</name></author>").join("\n")}
  <summary type="text">${esc(node.summary || node.title)}</summary>
</entry>` };
  });
  const last = items.map(i => i.at).sort().at(-1) ?? (Number.isFinite(Date.parse(snapshotTime)) ? new Date(snapshotTime).toISOString() : "1970-01-01T00:00:00.000Z");
  return new Response(`<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>sphincs.review · Research news</title>
<id>${origin}/news.xml</id>
<link rel="self" href="${origin}/news.xml"/>
<link href="${origin}/news/"/>
<updated>${last}</updated>
${items.map(i=>i.xml).join("\n")}
</feed>`,{ headers:{"content-type":"application/atom+xml; charset=utf-8"} });
};

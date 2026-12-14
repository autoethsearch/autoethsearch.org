import { topicFor } from "./news.ts";
import { loginOf, personHref, hrefFor, sha256 } from "./data.ts";
import { authorRecords, mapRecordLabel, focusesFor, mappedRecords, mapFiles, mapTopics, authorMapUrl } from "./map-records.ts";

const authors = [...authorRecords.keys()].sort((a,b) => loginOf(a).localeCompare(loginOf(b)) || a-b);
const keys = [...mapTopics.map(t => t.id),...mapFiles];
// Store each publication once, including work with multiple authors.
export const records = mappedRecords.map(n => ({
  id:n.id, href:hrefFor(n.id), date:n.created, title:topicFor(n),
  label:mapRecordLabel(n),
  authors:n.authors.map(id => [loginOf(id),personHref(id)]),
  nodes:focusesFor(n.id).map(key => keys.indexOf(key)),
}));
export const contributors = authors.map(id => ({
  key:"u"+id, name:loginOf(id), profile:personHref(id), link:authorMapUrl(id),
  indices:authorRecords.get(id)!,
}));
// Small maps stay self-contained. Larger maps share one immutable index
// across both pages, while each topic and file retains a five-record preview.
export const external = records.length > 100 || contributors.length > 100;
export const publicationIndex = JSON.stringify({records,contributors});
export const publicationHash = sha256(publicationIndex);

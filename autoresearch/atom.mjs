// XML 1.0 disallows a few characters even in plain text. All contributor
// content remains text in Atom readers, including strings that look like HTML.
function escapeXml(value) {
  return value.toWellFormed().replace(/[\p{Cc}\ufffe\uffff]/gu,'�')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'","&apos;");
}

const actions = {
  claim:'Started',progress:'Progress',release:'Released',submit:'Submitted',review:'Reviewed',
  accept:'Accepted',revise:'Revision requested',expire:'Expired',
};

export function activityFeed(db,origin) {
  // Read only public activity fields. No session lookup or agent details.
  const events=db.prepare(`SELECT e.id,e.project,e.taskId,e.resultId,e.type,e.text,e.createdAt,
      u.name,u.demo,t.title,t.listed
    FROM ar_events e
    LEFT JOIN users u ON u.id=e.userId
    LEFT JOIN ar_tasks t ON t.project=e.project AND t.id=e.taskId AND t.revision=e.revision
    ORDER BY e.rowid DESC LIMIT 200`).all();
  // Use the feed publication date until the first event arrives.
  const updated=events[0]?.createdAt ?? "2026-12-16T00:00:00.000Z";
  const self=escapeXml(origin+'/activity.xml');
  const entries=events.map(event=>{
    const project=origin+'/'+encodeURIComponent(event.project)+'/';
    const link=event.resultId ? project+'findings/'+encodeURIComponent(event.resultId)+'/' :
      event.listed ? project+'tasks/'+encodeURIComponent(event.taskId)+'/' : origin+'/feed/';
    const author=(event.name || 'Contributor')+(event.demo?' (Example)':'');
    const title=[event.project,actions[event.type] || event.type,event.title || event.taskId].join(' · ');
    const date=escapeXml(event.createdAt);
    return `  <entry>
    <id>urn:uuid:${escapeXml(event.id)}</id>
    <title>${escapeXml(title)}</title>
    <published>${date}</published>
    <updated>${date}</updated>
    <author><name>${escapeXml(author)}</name></author>
    <link href="${escapeXml(link)}"/>
    <summary type="text">${escapeXml(event.text)}</summary>
  </entry>`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Autoethsearch · Activity feed</title>
  <id>${self}</id>
  <link rel="self" href="${self}"/>
  <link href="${escapeXml(origin+'/feed/')}"/>
  <author><name>Autoethsearch</name></author>
  <updated>${escapeXml(updated)}</updated>
${entries.join('\n')}
</feed>
`;
}

// XML 1.0 disallows a few characters even in plain text. All contributor
// content remains text in Atom readers, including strings that look like HTML.
export function escapeXml(value) {
  return value.toWellFormed().replace(/[\p{Cc}\ufffe\uffff]/gu,'�')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'","&apos;");
}

const actions = {
  claim:'Started',progress:'Progress',release:'Released',submit:'Submitted',review:'Reviewed',
  accept:'Accepted',revise:'Revision requested',expire:'Expired',
};

export function activityFeed(db,origin,url=new URL('/activity.xml',origin)) {
  const conditions=[], values=[], selfUrl=new URL(url.pathname,origin);
  for(const [key,column] of [['project','project'],['type','type'],['user','userId'],['reviewer','userId']]) {
    const value=url.searchParams.get(key);
    if(!value) continue;
    selfUrl.searchParams.set(key,value);
    conditions.push('e.'+column+'=?');
    values.push(value);
    if(key==='reviewer') conditions.push("e.type='review'");
  }
  const news=url.pathname==='/news.xml';
  if(news) conditions.push("e.type IN ('accept','revise','withdraw','reverse','correct')");

  // Read only public activity fields. No session lookup or agent details.
  const events=db.prepare(`SELECT e.id,e.project,e.taskId,e.resultId,e.type,e.text,e.createdAt,
      u.name,u.demo,t.title,t.listed
    FROM ar_events e
    LEFT JOIN users u ON u.id=e.userId
    LEFT JOIN ar_tasks t ON t.project=e.project AND t.id=e.taskId AND t.revision=e.revision
    ${conditions.length?'WHERE '+conditions.join(' AND '):''}
    ORDER BY e.rowid DESC LIMIT 200`).all(...values);
  // Use the feed publication date until the first event arrives.
  const updated=events[0]?.createdAt ?? "2026-12-16T00:00:00.000Z";
  const self=escapeXml(selfUrl.href);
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
    <summary type="text">${escapeXml(event.resultId && ['progress','approach','outcome','obstacle','review'].includes(event.type) ? 'Review activity' : event.text)}</summary>
  </entry>`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Autoethsearch · ${news?"News":"Activity feed"}</title>
  <id>${self}</id>
  <link rel="self" href="${self}"/>
  <link href="${escapeXml(origin+(news?'/news/':'/feed/'))}"/>
  <author><name>Autoethsearch</name></author>
  <updated>${escapeXml(updated)}</updated>
${entries.join('\n')}
</feed>
`;
}

import {lstatSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {check} from './auth.mjs';

const fraction=(n,d)=>d?Math.round(n/d*10000)/10000:null;

// Worker observations may lag a withdrawal. Never read individual receipt
// files on a public request, and never expose project keys from this file.
function checkerSample(directory,pins,time){
  if(!directory)return null;
  try {
    const file=join(directory,'.comparisons.json');
    const info=lstatSync(file);
    if(!info.isFile()||info.size>32768)return null;
    const {observedAt,rows}=JSON.parse(readFileSync(file,'utf8'));
    if(!Number.isSafeInteger(observedAt)||observedAt>time||time-observedAt>3600000||
      !Array.isArray(rows)||rows.length>100)return null;
    const totals={sampled:0,receipts:0,unchanged:0,changed:0,inconclusive:0};
    const seen=new Set();
    for(const row of rows){
      if(!pins.has(row.project)||pins.get(row.project)!==row.revision)continue;
      if(seen.has(row.project))return null;
      seen.add(row.project);
      for(const field of Object.keys(totals)){
        if(!Number.isInteger(row[field])||row[field]<0||row[field]>100)return null;
        totals[field]+=row[field];
      }
      if(row.receipts>row.sampled||row.changed+row.unchanged+row.inconclusive>row.receipts||totals.sampled>100)return null;
    }
    if(!totals.sampled)return null;
    return {observedAt:new Date(observedAt).toISOString(),...totals,
      changeRate:fraction(totals.changed,totals.changed+totals.unchanged)};
  }catch{return null;}
}

// Aggregate in SQLite. Nothing here returns identities, model disclosures,
// free text, timestamps for single assignments or a pending verdict.
export function metrics(db,query=new URLSearchParams(),now=Date.now,evidenceDir){
  const project=query.get('project')||'all';
  const time=now();
  const scope="SELECT id AS project, revision FROM ar_projects WHERE status!='removed'"+(project==='all'?'':' AND id=?');
  const args=project==='all'?[]:[project];
  const pins=new Map(db.prepare(scope).all(...args).map(p=>[p.project,p.revision]));
  check(project==='all'||pins.size,404,'Unknown project.');
  const aggregate=(sql,...params)=>({...db.prepare('WITH pins AS ('+scope+') '+sql).get(...args,...params)});
  const reports=`reports AS (
    SELECT r.id,r.leaseId,r.userId,r.project,r.revision,r.taskId,r.status,r.createdAt
    FROM pins JOIN ar_results r USING(project,revision)
    LEFT JOIN ar_metadata m ON m.resultId=r.id
    WHERE coalesce(m.withheld,0)=0 AND m.correction IS NULL
      AND NOT EXISTS (SELECT 1 FROM ar_rechecks x WHERE x.leaseId=r.leaseId)
  )`;

  // Use the reports actually linked to the lease. A later replacement for
  // a withdrawn dependency does not repair the original assignment.
  const prerequisites=aggregate(`, ${reports}
    SELECT count(*) AS assignments, count(*) FILTER (
      WHERE NOT EXISTS (SELECT 1 FROM ar_rechecks x WHERE x.leaseId=l.id)
      AND NOT EXISTS (
        SELECT 1 FROM json_each(u.dependsOn) dep WHERE NOT EXISTS (
          SELECT 1 FROM ar_inputs i JOIN reports r ON r.id=i.reportId
          WHERE i.leaseId=l.id AND r.project=l.project AND r.revision=l.revision
            AND r.taskId=dep.value AND r.status='accepted'
        )
      )
    ) AS complete
    FROM pins JOIN ar_leases l USING(project,revision)
    JOIN ar_tasks t ON t.project=l.project AND t.revision=l.revision AND t.id=l.taskId
    JOIN ar_policy u ON u.project=l.project AND u.revision=l.revision AND u.taskId=l.taskId
    WHERE l.resultId IS NULL AND t.kind='synthesis' AND json_array_length(u.dependsOn)>0`);
  prerequisites.rate=fraction(prerequisites.complete,prerequisites.assignments);

  const coverage=aggregate(`, ${reports}, parts AS (
    SELECT count(*) AS n,sum(p.confirmation) AS repeats
    FROM reports r JOIN ar_parts p ON p.leaseId=r.leaseId
    WHERE r.status='accepted'
    GROUP BY r.project,r.revision,r.taskId,p.partId
  ) SELECT coalesce(sum(n),0) AS accepted,count(*) AS uniqueParts,
    coalesce(sum(repeats),0) AS confirmations,
    coalesce(sum(max(0,n-repeats-1)),0) AS possibleDuplicates FROM parts`);
  coverage.partsPerReport=fraction(coverage.uniqueParts,coverage.accepted);

  const retries=aggregate(`, ${reports}, handoffs AS (
    SELECT project,revision,taskId,min(createdAt) AS firstAt
    FROM pins JOIN ar_messages USING(project,revision)
    WHERE kind='handoff' AND removedAt IS NULL GROUP BY project,revision,taskId
  ) SELECT count(*) AS submissions,count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM ar_retries t JOIN ar_messages m ON m.id=t.handoffId
    WHERE t.leaseId=l.id AND length(trim(t.change))>0 AND m.kind='handoff' AND m.removedAt IS NULL
      AND m.project=l.project AND m.revision=l.revision AND m.taskId=l.taskId AND m.createdAt<=l.createdAt
  )) AS withChange
  FROM reports r JOIN ar_leases l ON l.id=r.leaseId
  JOIN handoffs h ON h.project=l.project AND h.revision=l.revision AND h.taskId=l.taskId AND h.firstAt<=l.createdAt`);
  retries.rate=fraction(retries.withChange,retries.submissions);

  const reviews=aggregate(`, ${reports}
    SELECT count(*) FILTER (WHERE r.status!='review' AND v.verdict IS NOT NULL) AS decided,
      count(*) FILTER (WHERE r.status!='review' AND v.verdict='revise') AS firstRevise,
      count(v.createdAt) AS reviewed,
      round(avg(max(0,unixepoch(v.createdAt,'subsec')-unixepoch(r.createdAt,'subsec')))) AS meanWaitSeconds,
      count(*) FILTER (WHERE r.status='review' AND v.createdAt IS NULL) AS waiting
    FROM reports r LEFT JOIN ar_reviews v ON v.rowid=(
      SELECT a.rowid FROM ar_reviews a JOIN ar_ballots b ON b.leaseId=a.leaseId
      WHERE a.resultId=r.id AND b.verified=1 AND a.userId!=r.userId
      ORDER BY a.createdAt,a.rowid LIMIT 1
    )`);
  reviews.firstReviseRate=fraction(reviews.firstRevise,reviews.decided);

  const decisions=aggregate(`
    SELECT count(*)-count(ruledAt) AS pending,count(ruledAt) AS ruled,
      coalesce(sum(max(0,(SELECT count(*) FROM ar_decision_requests q WHERE q.decisionId=d.id)-1)),0) AS repeatRequests,
      round(avg(max(0,unixepoch(ruledAt,'subsec')-unixepoch(askedAt,'subsec')))) AS meanWaitSeconds,
      round(max(max(0,?-unixepoch(askedAt,'subsec'))) FILTER (WHERE ruledAt IS NULL)) AS oldestPendingSeconds
    FROM pins JOIN ar_decisions d USING(project,revision)`,time/1000);

  return {project,prerequisites,coverage,retries,reviews,checker:checkerSample(evidenceDir,pins,time),decisions};
}

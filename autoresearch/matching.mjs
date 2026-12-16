// A task may have several complementary pieces, each with a separate optional
// confirmation. The same role is never filled again while under review.
export function coverage(brief,reports,leases) {
  if(!brief?.parts) return null;
  const roles=[];
  for(const confirmation of [false,true])for(const part of brief.parts) {
    if(confirmation&&!part.confirm)continue;
    const matches=r=>r.partId===part.id&&!!r.confirmation===confirmation;
    const assigned=leases.some(l=>!l.resultId&&matches(l));
    const status=reports.some(r=>matches(r)&&r.status==='accepted')?'accepted':
      reports.some(r=>matches(r)&&r.status==='review')?'review':assigned?'active':'open';
    roles.push({partId:part.id,confirmation,status});
  }
  return roles;
}

export function assignPart(task,userId,reports) {
  return task.coverage.find(role=>role.status==='open'&&
    !reports.some(r=>r.status!=='revise'&&!r.needsRecheck&&r.project===task.project&&r.revision===task.revision&&
      r.taskId===task.id&&r.partId===role.partId&&(r.userId===userId||r.reviews.some(v=>v.userId===userId))));
}

export function reviewPreference(db,report,family) {
  if(!family||family==='other')return 0;
  const prior=db.prepare(`SELECT family FROM ar_families WHERE leaseId IN
    (SELECT leaseId FROM ar_results WHERE id=? UNION SELECT leaseId FROM ar_reviews WHERE resultId=?)`)
    .all(report.id,report.id);
  if(!prior.length)return 0;
  return prior.some(p=>p.family===family)?-1:1;
}

// Shared by the browser, assignment service and read-only tools. Only expose
// public references. Never attach a vote or a pending author's draft.
export function prerequisites(data,task) {
  const local=r=>r.project===task.project && r.revision===task.revision;
  return (task?.dependsOn??[]).map(taskId=>{
    const candidates=data.results.filter(r=>local(r)&&r.taskId===taskId);
    const accepted=candidates.filter(r=>r.status==='accepted'&&!r.withheld&&!r.correction&&!r.needsRecheck);
    const reports=accepted.slice(0,8).map(({id,title,revision,sourceRevision=revision,project,evidence})=>({
      id,title,revision,sourceRevision,paths:evidence?.paths?.slice(0,500)??'',limits:evidence?.limits?.slice(0,400)??'',
      href:'/'+encodeURIComponent(project)+'/findings/'+encodeURIComponent(id)+'/',
    }));
    return {taskId,title:data.tasks.find(t=>local(t)&&t.id===taskId)?.title??taskId,
      reports,total:accepted.length,blocked:!reports.length||!!task.blockedBy?.includes(taskId),
      needsRecheck:candidates.some(r=>r.correction||r.needsRecheck)};
  });
}

// The task's catalog revision identifies the assignment. Its source commit can change.
const taskKey=(row,id=row.taskId??row.id)=>`task:${row.project}:${row.revision}:${id}`;
const reportKey=id=>'report:'+id;

// Pack one mark per public record. Start with the records with the most
// connections, then place their neighbors in the closest free positions.
function layout(nodes,edges,index) {
  const size=nodes.length;
  if(!size) return;
  const step=Math.min(46,154/Math.sqrt(size));
  const places=Array.from({length:size},(_,i)=>{
    const angle=i*Math.PI*(3-Math.sqrt(5))+index*.89;
    const r=Math.min(100-step*.47,step*.54*Math.sqrt(size))*Math.sqrt((i+.5)/size);
    return {x:r*Math.cos(angle),y:r*Math.sin(angle)};
  }).reverse();
  const neighbors=new Map(nodes.map(n=>[n,[]]));
  for(const {from,to} of edges) {
    neighbors.get(from).push(to);
    neighbors.get(to).push(from);
  }
  const order=[...nodes].sort((a,b)=>neighbors.get(b).length-neighbors.get(a).length);
  for(const node of order) {
    if(node.x===undefined) Object.assign(node,places.pop(),{step});
    for(const next of neighbors.get(node)) {
      if(next.x!==undefined) continue;
      let nearest=Infinity,at=0;
      for(const [j,p] of places.entries()) {
        const d=(p.x-node.x)**2+(p.y-node.y)**2;
        if(d<nearest) {nearest=d;at=j}
      }
      Object.assign(next,places.splice(at,1)[0],{step});
    }
  }
}

export function universe(data) {
  const byKey=new Map();
  const groups=data.projects.map(project=>({project,nodes:[],edges:[]}));
  const byProject=new Map(groups.map(g=>[g.project.id,g]));
  function add(key,task,report) {
    const item=report??task;
    const group=byProject.get(item.project);
    if(!group) return;
    const node={key,task,report,status:item.status,active:[]};
    group.nodes.push(node);
    byKey.set(key,node);
  }
  for(const task of data.tasks) add(taskKey(task),task,null);
  for(const report of data.results) {
    if(!report.withheld) add(reportKey(report.id),byKey.get(taskKey(report))?.task??null,report);
  }
  for(const lease of data.leases) {
    if(lease.status!=='active') continue;
    const target=byKey.get(lease.resultId?reportKey(lease.resultId):taskKey(lease));
    if(target && taskKey(target.report??target.task)===taskKey(lease)) target.active.push(lease);
  }
  groups.forEach(({nodes,edges},index)=>{
    for(const to of nodes) {
      const {task,report}=to;
      if(report) {
        if(task) edges.push({from:byKey.get(taskKey(task)),to,kind:'report'});
        continue;
      }
      for(const id of task.dependsOn??[]) {
        const from=byKey.get(taskKey(task,id));
        if(from) edges.push({from,to,kind:'dependency'});
      }
      if(task.parentId) {
        const from=byKey.get(reportKey(task.parentId));
        if(from?.report.project===task.project && from.report.revision===task.revision)
          edges.push({from,to,kind:'follow-up'});
      }
    }
    layout(nodes,edges,index);
  });
  return groups;
}

const labels={open:'available',leased:'in progress',review:'pending',done:'complete',revise:'revision requested'};

export function matches({task,report,status,active},query,data) {
  const terms=query.trim().toLowerCase().split(/\s+/);
  if(!terms[0]) return true;
  const item=report??task;
  const project=data.projects.find(p=>p.id===item.project);
  const fields=[item.project,project?.name,project?.repository,item.sourceRevision,item.revision,
    status,labels[status],task?.id,task?.title,task?.question,task?.kind,task?.brief?.scope,task?.methods,task?.dependsOn];
  function person(id) {
    if(!id) return;
    const user=data.users.find(u=>u.id===id);
    fields.push(id,user?.name,user?.github);
  }
  for(const lease of active) {
    fields.push('active working agent',lease.method,lease.partId);
    person(lease.userId);
  }
  if(report) {
    fields.push('report',report.id,report.taskId,report.title,report.body,report.outcome,
      report.partId,report.severity,...Object.values(report.evidence??{}));
    person(report.userId);
    for(const review of report.reviews??[]) person(review.userId);
  } else {
    fields.push('task',task.parentId?'follow-up':'',task.blockedBy?.length?'blocked':'');
    person(task.proposer);
  }
  const text=fields.join(' ').toLowerCase();
  return terms.every(term=>text.includes(term));
}

// The task's catalog revision identifies the assignment. Its source commit can change.
const taskKey=(row,id=row.taskId??row.id)=>`task:${row.project}:${row.revision}:${id}`;
const reportKey=id=>'report:'+id;

// Walk three spiral arms from the inside out. Keep each task and its reports
// together on the shortest arm. Equal increments in squared radius leave
// roughly equal space between stars as the arms curve outwards.
function layout(nodes,index) {
  const arms=[[],[],[]];
  const families=Map.groupBy(nodes,n=>n.task??n.report);
  for(const family of families.values()) {
    const arm=arms.reduce((a,b)=>a.length<=b.length?a:b);
    // Put the task between its reports so the first two each get a neighboring slot.
    const parent=family.shift();
    family.splice(Math.floor(family.length/2),0,parent);
    for(const node of family) arm.push(node);
  }
  const span=Math.max(20,...arms.map(a=>3*a.length-1));
  const tilt=index%2 ? .34 : -.34,cos=Math.cos(tilt),sin=Math.sin(tilt);
  arms.forEach((arm,j)=>arm.forEach((node,i)=>{
    const r=Math.sqrt(24**2+(94**2-24**2)*(3*i+j)/span);
    const angle=index*1.7+j*2*Math.PI/3+r*.053*Math.sqrt(span/20);
    const x=r*Math.cos(angle),y=.78*r*Math.sin(angle);
    node.x=x*cos-y*sin;
    node.y=x*sin+y*cos;
  }));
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
    layout(nodes,index);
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

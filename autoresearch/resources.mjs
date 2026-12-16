import { prerequisites } from './evidence.mjs';
import { readExport } from './history.mjs';
import { check } from './auth.mjs';
import { verifyAudit } from './audit.mjs';

// The catalog is available separately. Readiness checks and individual
// assignments should not carry every unrelated question into an agent's context.
export function projectInfo({tasks,...info}) {
  return info;
}

const note=e=>['progress','approach','outcome','obstacle'].includes(e.type);
const same=(r,l)=>r.project===l.project&&r.revision===l.revision&&r.taskId===l.taskId;
export function context(data,lease,cursor) {
  const task=data.tasks?.find(t=>t.id===lease.taskId&&t.project===lease.project&&t.revision===lease.revision);
  const prior=data.results.filter(r=>same(r,lease)&&r.id!==lease.resultId&&!r.withheld);
  const notes=lease.resultId?[]:data.events.filter(e=>note(e)&&same(e,lease)&&!e.resultId);
  // The cursor spans the whole stream, including the caller’s own updates.
  // Filter before limiting the initial batch so self-posts cannot hide peer notes.
  const last=cursor?notes.findIndex(e=>e.id===cursor):-1;
  const peers=notes.slice(0,last<0?undefined:last).filter(e=>e.userId!==lease.userId);
  return {
    prerequisites:prerequisites(data,task),
    focus:task?.brief?.parts?.find(p=>p.id===lease.partId)?.focus,
    confirmation:lease.confirmation?'Derive a separate answer first. Then compare evidence and record differences.':undefined,
    history:prior.slice(0,5).map(({id,status,title,sourceRevision,createdAt,evidence,needsRecheck})=>({id,status,title,sourceRevision,createdAt,needsRecheck,
      limits:evidence?.limits?.slice(0,400)??''})),
    notes:(last<0?peers.slice(0,8):peers).reverse(),
    cursor:notes[0]?.id??null,
    suggestedMethod:lease.method,
    researchLead:lease.lead?'Compare prior evidence, identify gaps and suggest independent follow-ups.':null,
  };
}

export function attention(data,id) {
  return [
    ...data.leases.filter(l=>l.userId===id&&l.status==='active').map(l=>({
      project:l.project,taskId:l.taskId,resultId:l.resultId,type:'assignment',
      message:'Submit, update or release your current assignment.',
    })),
    ...data.results.filter(r=>r.userId===id&&r.status==='revise').map(r=>({
      project:r.project,taskId:r.taskId,resultId:r.id,type:'revision',
      message:r.withheld?'Your report has been withheld.':'Review the feedback on your report.',
    })),
  ];
}

function page(query) {
  const number=(name,fallback,min,max)=>{
    const raw=query.get(name);
    if(raw===null) return fallback;
    check(/^\d+$/.test(raw)&&+raw>=min&&+raw<=max,400,'Invalid '+name+'.');
    return +raw;
  };
  return {limit:number('limit',50,1,200),offset:number('offset',0,0,1e9)};
}

export function resource(path,query,db,snapshot,personal,engine) {
  if(path==='/api/audit/verify') return verifyAudit(db);
  const {limit,offset}=page(query);
  if(path==='/api/audit') {
    check(!query.has('project'),400,'Audit history spans the full platform.');
    const total=db.prepare('SELECT count(*) AS total FROM ar_audit').get().total;
    const items=db.prepare('SELECT * FROM ar_audit ORDER BY seq LIMIT ? OFFSET ?').all(limit,offset);
    return {items,total,offset,limit};
  }
  if(path==='/api/exports'||path.startsWith('/api/exports/')) {
    snapshot();
    return readExport(db,path,query,limit,offset);
  }
  if(['/api/results','/api/leases','/api/field-notes','/api/questions','/api/events'].includes(path))
    return engine.page(path,query,limit,offset);
  const data=snapshot();
  const project=query.get('project')||'all';
  const scoped=project!=='all';
  if(scoped) {
    check(data.projects.some(p=>p.id===project),404,'Unknown project.');
    data.projects=data.projects.filter(p=>p.id===project);
    for(const k of ['leases','results','events','tasks','awards','questions']) {
      data[k]=data[k].filter(row=>row.project===project);
    }
    const ids=new Set(['leases','results','events','awards','questions'].flatMap(k=>data[k].map(r=>r.userId)));
    data.users=data.users.filter(u=>ids.has(u.id));
    if(data.operations) {
      const projects=data.operations.projects.filter(p=>p.id===project);
      const ready=projects.some(p=>p.ready);
      const incidents=data.operations.incidents.filter(i=>i.scope==='all'||i.scope===project);
      data.operations={...data.operations,projects,incidents,ready,mode:ready?'normal':'paused'};
    }
  }
  const list=rows=>({items:rows.slice(offset,offset+limit),total:rows.length,offset,limit});
  const capacity=data.tasks.reduce((n,t)=>n+
    (!data.operations||data.operations.projects.some(p=>p.id===t.project&&p.ready)?t.availableSlots:0),0);
  const active=data.leases.filter(l=>l.status==='active').length;
  const status={ok:true,projects:data.projects,now:data.now,githubEnabled:data.githubEnabled,
    operations:data.operations,capacity,active};
  switch(path) {
    case '/api/snapshot': return data;
    case '/api/status': return query.get('include')==='tasks'?status:
      {...status,projects:data.projects.map(projectInfo)};
    case '/api/board': return {...status,tasks:data.tasks};
    case '/api/projects': return list(data.projects);
    case '/api/tasks': return list(data.tasks);
    case '/api/me': {
      const account=personal(data);
      if(scoped) {
        const ids=new Set(data.results.map(r=>r.id));
        account.reviewedIds=account.reviewedIds.filter(id=>ids.has(id));
        account.agents=account.agents.filter(a=>a.project==='all'||a.project===project);
      }
      return account;
    }
    case '/api/me/attention': return list(personal(data).attention);
    case '/api/me/ledger': return list(personal(data).ledger);
    case '/api/auth/sessions': return list(personal(data).sessions);
    default: {
      const match=/^\/api\/(tasks|leases|results|projects|progress)\/([a-zA-Z0-9_-]+)$/.exec(path);
      check(match,404,'Page not found.');
      const [,type,key]=match;
      if(type==='progress') {
        const user=data.users.find(u=>u.id===key||u.github?.toLowerCase()===key.toLowerCase());
        check(user,404,'Contributor not found.');
        const mine=row=>row.userId===user.id;
        return {user,leases:list(data.leases.filter(mine)),results:list(data.results.filter(mine)),
          events:list(data.events.filter(mine)),awards:list(data.awards.filter(mine))};
      }
      const selected=data[type].filter(row=>row.id===key);
      check(selected.length,404,'Record not found.');
      check(selected.length===1,400,'Select a project to disambiguate this task ID.');
      return selected[0];
    }
  }
}

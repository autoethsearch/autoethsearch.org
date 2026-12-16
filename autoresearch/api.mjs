import { metrics } from './metrics.mjs';
import { collaboration, listMessages, message } from './commons.mjs';
import { decisions } from './decisions.mjs';
import { publicState, conditionalState } from './state.mjs';
import { attention, context, projectInfo, resource } from './resources.mjs';
import { initReceipts, mutate } from './receipts.mjs';
import { accounts, check, line } from './auth.mjs';
import { Engine } from './engine.mjs';
import { seed } from './seed.mjs';
import { protocol } from './protocol.mjs';

export function api(db, projects, options) {
  const {origin,github,now=Date.now,ops}=options;
  initReceipts(db);
  const auth=accounts(db,options);
  if(options.examples && !db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
    seed(db,projects,(...args)=>db.prepare('INSERT INTO users (id,name,bio,createdAt,demo) VALUES(?,?,?,?,1)').run(...args));
  }
  const engine=new Engine(db,projects,{now,ops});
  const council=decisions(db,now);
  // A grant for one specific assignment must never move to a replacement
  // revision even if the new catalog uses the same local task ID.
  db.prepare(`DELETE FROM agents WHERE (target IS NOT NULL OR result IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM ar_projects p WHERE p.id=agents.project AND agents.pin=p.revision)`).run();
  const getProject=id=>projects.find(p=>p.id===id);
  function selection({project='all',taskId,resultId}) {
    check(project==='all'||getProject(project)?.status==='active',400,'Choose an active project.');
    check(!(taskId!=null && resultId!=null),400,'Choose a task or review.');
    if (taskId!=null || resultId!=null) {
      const data=engine.snapshot();
      check(project!=='all' && (taskId!=null ?
        data.tasks.some(t=>t.project===project&&t.id===taskId) :
        data.results.some(r=>r.project===project&&r.id===resultId)),404,'This assignment does not exist.');
    }
    return {project,taskId:taskId??undefined,resultId:resultId??undefined};
  }
  function next(id,agent,input) {
    if(agent) {
      check(!input.project&&!input.taskId&&!input.resultId,400,'Use the approved assignment scope.');
      input={project:agent.project,taskId:agent.target??undefined,resultId:agent.result??undefined};
    }
    const selected=selection(input);
    // Bind new leases to this credential within the claim transaction, after
    // expiring silent workers and calculating grace for still-active work.
    if(agent) selected.bind=(lease,existing)=>{
      if(existing) {
        check(db.prepare('SELECT 1 FROM assignment_keys WHERE leaseId=? AND agentId=?').get(lease.id,agent.id),
          409,'Finish or release your other assignment first.');
      } else {
        db.prepare('INSERT INTO assignment_keys VALUES(?,?)').run(lease.id,agent.id);
      }
    };
    const lease=engine.next(id,selected.project,selected);
    if(!lease) return {lease:null};
    const data=engine.snapshot();
    const task=data.tasks.find(t=>t.project===lease.project&&t.id===lease.taskId&&t.revision===lease.revision);
    const result=data.results.find(r=>r.id===lease.resultId);
    return {lease,task:{...task,sourceRevision:lease.sourceRevision},project:projectInfo(getProject(lease.project)),context:{...context(data,lease),collaboration:collaboration(db,lease),rulings:council.rulings(lease)},
      result:result && {...result,reviews:undefined}};
  }
  const shared=publicState(db,now,()=>({...engine.snapshot(),projects,users:auth.publicUsers(),me:null,agents:[]}));
  function snapshot(data=shared().data) {
    return {...data,operations:ops?.snapshot?.(),now:new Date(now()).toISOString(),githubEnabled:!!(github?.id && github?.secret)};
  }
  function personal(req,data,id) {
    check(id,401,'Sign in to see your work.');
    const reviewedIds=db.prepare('SELECT resultId FROM ar_reviews WHERE userId=?').all(id).map(v=>v.resultId);
    const active=data.leases.find(v=>v.userId===id&&v.status==='active');
    const connected=active&&db.prepare(`SELECT 1 FROM assignment_keys k JOIN agents a ON a.id=k.agentId
      WHERE k.leaseId=? AND a.expires>?`).get(active.id,now());
    const browserLeaseId=active&&!connected?active.id:null;
    return {me:id,browserLeaseId,reviewedIds,preferences:engine.preferences(id),sessions:auth.sessions(req,id),agents:auth.agents(id),
      attention:attention(data,id),ledger:data.awards.filter(row=>row.userId===id)};
  }
  function route(req,res,url,body) {
    const path=url.pathname.replace(/^\/api\/v1\//,'/api/');
    const get=req.method==='GET'||req.method==='HEAD';
    if (get && path==='/api/health') {
      db.prepare('SELECT 1 FROM users LIMIT 1').get();
      return {ok:true,projects:projects.length};
    }
    if(get && path==='/protocol.txt') return protocol(origin,selection(Object.fromEntries(url.searchParams)));
    if(get && ['/login/github','/auth/github/callback'].includes(path)) return auth.login(req,res,url);
    const {id,agent}=auth.identify(req);
    if(get && path==='/api/coordination') return metrics(db,url.searchParams,now,options.evidenceDir);
    if(get && path==='/api/messages') return listMessages(db,url.searchParams);
    if(get && path==='/api/decisions') return council.list(url.searchParams);
    if(get && path==='/api/pair/status' && agent) return {approved:!!id,project:agent.project};
    if(get && path==='/api/state' && !agent) {
      const cached=shared(),data=snapshot(cached.data);
      const viewer=id?personal(req,data,id):null;
      if(viewer) {
        // Handles can be reassigned. Keep the stable avatar URL out of public snapshots.
        const provider=db.prepare('SELECT providerId FROM users WHERE id=? AND demo=0').get(id)?.providerId;
        if(/^[1-9]\d*$/.test(provider)) viewer.avatarUrl='https://avatars.githubusercontent.com/u/'+provider+'?s=64';
      }
      return conditionalState(req,res,data,cached.hash,viewer);
    }
    if(get && path==='/api/pair/request' && !agent) return auth.pending(line(url.searchParams.get('id'),40));
    if(get&&!agent&&!['/api/pair/status','/api/state'].includes(path))
      return resource(path,url.searchParams,db,snapshot,data=>personal(req,data,id),engine);
    check(!get,404,'Page not found.');
    if (!agent) {
      if(path==='/api/pair/start') return auth.start({...selection(body),name:body.name,pin:getProject(body.project)?.revision});
      if(path==='/api/guest') return {id:id||auth.guest(req,res)};
      if(path==='/api/logout') {auth.logout(req,res);return {ok:true};}
    }
    check(id,401,'Sign in or approve the connection first.');
    if(!agent) {
      if(path==='/api/auth/refresh') return auth.refresh(req,res,id);
      if(path==='/api/sessions/revoke') return auth.endSession(req,res,id,line(body.id,64));
    }
    return mutate(db,req,path,body,id,agent,now,()=>action(id,agent,path,body));
  }
  function action(id,agent,path,body) {
    if(!agent) {
      if(path==='/api/preferences') return engine.preferences(id,body);
      if(path==='/api/pair/renew') return auth.renew(id,line(body.id,40));
      if(path==='/api/profile') {auth.profile(id,body);return {ok:true};}
      if(path==='/api/pair/approve') {
        const pending=auth.pending(line(body.id,40));
        selection({project:pending.project,taskId:pending.target,resultId:pending.result});
        auth.approve(id,pending.id);
        return {ok:true};
      }
      if(path==='/api/pair/revoke') {auth.revoke(id,line(body.id,40));return {ok:true};}
    }
    if(path==='/api/messages' && ['resolve','remove'].includes(body.kind)) return message(engine,id,agent,body);
    if(path==='/api/decisions') return council.ask(id,agent,body);
    if(path==='/api/decisions/rule') return council.rule(id,agent,body);
    if(path==='/api/next') return next(id,agent,body);
    if(['/api/questions','/api/reports','/api/concerns'].includes(path)) {
      if(agent) {
        check((agent.project==='all'||agent.project===body.project)&&!agent.target&&!agent.result,
          403,'This connection does not cover that project.');
      }
      return path==='/api/questions'?engine.ask(id,body):engine.concern(id,body);
    }
    const leaseId=line(body.leaseId,64);
    if(agent) {
      const lease=db.prepare('SELECT project FROM ar_leases JOIN assignment_keys ON ar_leases.id=assignment_keys.leaseId WHERE leaseId=? AND agentId=? AND userId=?')
        .get(leaseId,agent.id,id);
      check(lease && (agent.project==='all'||lease.project===agent.project),403,'This assignment belongs to another connection.');
    }
    switch(path) {
      case '/api/messages': return message(engine,id,agent,{...body,leaseId});
      case '/api/heartbeat':
      case '/api/extend': {
        const lease=engine.heartbeat(id,leaseId,path==='/api/extend',body.sourceRevision);
        const {notes,cursor}=context(engine.snapshot(),lease,body.cursor);
        return {...lease,notes,cursor,collaboration:collaboration(db,lease,body.messageCursor),rulings:council.rulings(lease),signal:Date.parse(lease.hardDeadline)<=now()?'submit-or-release':'active'};
      }
      case '/api/preflight': return engine.preflight(id,leaseId,body);
      case '/api/progress': return engine.progress(id,leaseId,body.text,body.type);
      case '/api/release': return engine.release(id,leaseId,body.handoff);
      case '/api/submit': return engine.submit(id,leaseId,body);
      case '/api/review': return engine.review(id,leaseId,body);
      default: check(false,404,'Unknown action.');
    }
  }
  return route;
}

import { accounts, check, line } from './auth.mjs';
import { Engine } from './engine.mjs';
import { seed } from './seed.mjs';
import { protocol } from './protocol.mjs';

export function api(db, projects, options) {
  const {origin,github,now=Date.now}=options;
  const auth=accounts(db,options);
  if(options.examples && !db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
    seed(db,projects,(...args)=>db.prepare('INSERT INTO users (id,name,bio,createdAt,demo) VALUES(?,?,?,?,1)').run(...args));
  }
  const engine=new Engine(db,projects,{now});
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
      const active=db.prepare(`SELECT a.agentId FROM ar_leases l LEFT JOIN assignment_keys a ON a.leaseId=l.id
        WHERE l.userId=? AND l.status='active' AND l.expiresAt>?`).get(id,new Date(now()).toISOString());
      check(!active || active.agentId===agent.id,409,'Finish or release your other assignment first.');
    }
    const selected=selection(input);
    const lease=engine.next(id,selected.project,selected);
    if(!lease) return {lease:null};
    if(agent) db.prepare('INSERT OR IGNORE INTO assignment_keys VALUES(?,?)').run(lease.id,agent.id);
    const data=engine.snapshot();
    const task=data.tasks.find(t=>t.project===lease.project&&t.id===lease.taskId&&t.revision===lease.revision);
    const result=data.results.find(r=>r.id===lease.resultId);
    return {lease,task,project:getProject(lease.project),result:result && {...result,reviews:undefined}};
  }
  function route(req,res,url,body) {
    const path=url.pathname;
    const get=req.method==='GET'||req.method==='HEAD';
    if (get && path==='/api/health') {
      db.prepare('SELECT 1 FROM users LIMIT 1').get();
      return {ok:true,projects:projects.length};
    }
    if(get && path==='/protocol.txt') return protocol(origin,selection(Object.fromEntries(url.searchParams)));
    if(get && ['/login/github','/auth/github/callback'].includes(path)) return auth.login(req,res,url);
    const {id,agent}=auth.identify(req);
    if(get && path==='/api/pair/status' && agent) return {approved:!!id,project:agent.project};
    if(get && path==='/api/state' && !agent) {
      return {...engine.snapshot(),projects,users:auth.publicUsers(),me:id,agents:id?auth.agents(id):[],
        now:new Date(now()).toISOString(),githubEnabled:!!(github?.id && github?.secret)};
    }
    if(get && path==='/api/pair/request' && !agent) return auth.pending(line(url.searchParams.get('id'),40));
    check(!get,404,'Page not found.');
    if (!agent) {
      if(path==='/api/pair/start') return auth.start({...selection(body),name:body.name,pin:getProject(body.project)?.revision});
      if(path==='/api/guest') return {id:id||auth.guest(req,res)};
      if(path==='/api/logout') {auth.logout(req,res);return {ok:true};}
    }
    check(id,401,'Sign in or approve the connection first.');
    if(!agent) {
      if(path==='/api/profile') {auth.profile(id,body);return {ok:true};}
      if(path==='/api/pair/approve') {
        const pending=auth.pending(line(body.id,40));
        selection({project:pending.project,taskId:pending.target,resultId:pending.result});
        auth.approve(id,pending.id);
        return {ok:true};
      }
      if(path==='/api/pair/revoke') {auth.revoke(id,line(body.id,40));return {ok:true};}
    }
    if(path==='/api/next') return next(id,agent,body);
    const leaseId=line(body.leaseId,64);
    if(agent) {
      const lease=db.prepare('SELECT project FROM ar_leases JOIN assignment_keys ON ar_leases.id=assignment_keys.leaseId WHERE leaseId=? AND agentId=? AND userId=?')
        .get(leaseId,agent.id,id);
      check(lease && (agent.project==='all'||lease.project===agent.project),403,'This assignment belongs to another connection.');
    }
    switch(path) {
      case '/api/progress': return engine.progress(id,leaseId,body.text);
      case '/api/release': return engine.release(id,leaseId);
      case '/api/submit': return engine.submit(id,leaseId,body);
      case '/api/review': return engine.review(id,leaseId,body);
      default: check(false,404,'Unknown action.');
    }
  }
  return route;
}

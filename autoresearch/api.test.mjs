import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { application } from './serve.mjs';
import { Engine } from './engine.mjs';

const origin = 'https://preview.example';
const first = 'lean-sphincs', second = 'lean-xmss';
const assignment = {project:first,taskId:'proof-assumptions'};
// Stable fixtures keep these tests independent of the current review pins and queue.
const projects = [
  [first, ['proof-assumptions','reference-vector','spec-coverage']],
  [second, ['leaf-assumption','verifier-build','signer-state']],
].map(([id,tasks])=>({
  id, name:id, repository:'ethereum/'+id, summary:'Sample project', status:'active',
  revision:'a'.repeat(40),
  tasks:tasks.map(id=>({id,title:id,question:'What is known about '+id+'?',kind:'proof',points:8})),
}));
const day = 86400_000;
const cookie = (response,key='session') => response.headers['set-cookie']
  .find(item=>item.startsWith('__Host-ar_'+key+'=')).split(';')[0];

// This fixture talks only to an ephemeral loopback socket. Even the OAuth
// callback goes through the same HTTP handler, with the provider stubbed.
async function site(t, options={}) {
  const db = new DatabaseSync(':memory:');
  const app = application(db,{origin,projects,...options});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(async()=>{
    await new Promise(resolve=>app.close(resolve));
    db.close();
  });
  async function send(path, {body, method=body===undefined?'GET':'POST', browser, agent,
                             headers={}, status=200, raw, sameSite=true}={}) {
    const input = raw ?? JSON.stringify(body);
    const req = request({
      host:'127.0.0.1', port:app.address().port, agent:false, path, method,
      headers:{
        Host:new URL(origin).host,
        ...(method==='POST'&&{'Content-Type':'application/json'}),
        ...(sameSite&&!agent&&{Origin:origin}),
        ...(browser&&{Cookie:browser}),
        ...(agent&&{Authorization:'Bearer '+agent.key}),
        ...headers,
      },
    });
    req.end(input);
    const [res] = await once(req,'response');
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    let bytes = Buffer.concat(chunks);
    if (res.headers['content-encoding']==='gzip') bytes = gunzipSync(bytes);
    const text = bytes.toString();
    const data = text && res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : null;
    assert.equal(res.statusCode,status,method+' '+path+' returned '+res.statusCode+' '+(data?.error??''));
    return {headers:res.headers,text,data};
  }
  async function guest() {
    const response = await send('/api/guest',{body:{}});
    return {id:response.data.id,browser:cookie(response)};
  }
  async function pair(scope={project:first}, user) {
    const {data} = await send('/api/pair/start',{body:{name:'Example agent',...scope},sameSite:false});
    const url = new URL(data.approvalUrl);
    assert.equal(url.origin,origin);
    assert.match(url.pathname,/^\/connect\/[\w-]+\/$/);
    const id = url.pathname.split('/')[2];
    if (user) await send('/api/pair/approve',{...user,body:{id}});
    return {...data,id};
  }
  return {send,guest,pair,db};
}

test('preview serves isolated assets, scoped protocols, compressed state and no server source', async t=>{
  const {send} = await site(t,{examples:true});
  const html = await send('/lean-xmss/board/',{headers:{'Accept-Encoding':'gzip'}});
  assert.match(html.headers['content-type'],/^text\/html/);
  assert.match(html.headers['content-security-policy'],/frame-ancestors 'none'/);
  assert.match(html.headers['content-security-policy'],/img-src 'self' https:\/\/avatars\.githubusercontent\.com;/);
  assert.equal(html.headers['x-content-type-options'],'nosniff');
  assert.equal(html.headers['referrer-policy'],'no-referrer');
  assert.equal((await send('/api/health')).data.ok,true);
  for (const path of ['/engine.mjs','/auth.mjs','/serve.mjs','/.git/config','/api/unknown']) {
    await send(path,{status:404});
  }
  const state = await send('/api/state',{headers:{'Accept-Encoding':'gzip'}});
  assert.equal(state.headers['cache-control'],'private, no-store');
  assert.equal(state.headers['content-encoding'],'gzip');
  assert.equal(state.data.me,null);
  assert.ok(state.data.users.length && state.data.users.every(u=>u.demo));
  assert.ok(state.data.results.some(r=>r.status==='accepted'));
  assert.ok(state.data.results.some(r=>r.status==='review'));
  assert.ok(state.data.tasks.some(t=>t.parentId));
  const protocol = await send('/protocol.txt?project='+first+'&taskId='+assignment.taskId);
  assert.match(protocol.headers['content-type'],/^text\/plain/);
  assert.ok(protocol.text.includes(JSON.stringify(assignment)));
  assert.ok(protocol.text.includes(origin));
  await send('/protocol.txt?project=all&taskId=foo',{status:404});
  await send('/protocol.txt?project=unknown',{status:400});
  await send('/login/github',{status:503});
});

test('reject cross-origin, oversized and malformed requests before session changes', async t=>{
  const {send} = await site(t);
  await send('/api/state',{headers:{Host:'other.example'},status:400});
  await send('/api/guest',{method:'PUT',status:405});
  await send('/api/guest',{body:{},headers:{Origin:'https://other.example'},status:403});
  await send('/api/guest',{body:{},sameSite:false,status:403});
  await send('/api/guest',{body:{},headers:{'Content-Type':'text/plain'},status:415});
  for (const raw of ['{','[1]','false','null','"object"']) {
    await send('/api/guest',{method:'POST',raw,status:400});
  }
  await send('/api/guest',{body:{ignored:'z'.repeat(24576)},status:413});
  await send('/api/profile',{body:{name:'Nobody',bio:''},status:401});
  assert.deepEqual((await send('/api/state')).data.users,[]);
});

test('browser session is host-only, expires, and signs out independently of connected agents', async t=>{
  let time = Date.now();
  const {send,pair} = await site(t,{now:()=>time});
  const response = await send('/api/guest',{body:{}});
  const browser = cookie(response);
  const session = response.headers['set-cookie'][0];
  for (const attr of ['HttpOnly','Secure','SameSite=Lax','Path=/']) assert.ok(session.includes(attr));
  assert.ok(!session.includes('Domain='));
  const id = response.data.id;
  assert.equal((await send('/api/guest',{browser,body:{}})).data.id,id);
  await send('/api/profile',{browser,body:{name:'No\nBreaks',bio:''},status:400});
  await send('/api/profile',{browser,body:{name:'Reviewer',bio:'Tests only.'}});
  const agent = await pair({project:'all'},{browser});
  const {data} = await send('/api/state',{browser});
  assert.equal(data.me,id);
  assert.equal(data.users[0].name,'Reviewer');
  assert.equal(data.avatarUrl,undefined);
  assert.equal(data.agents[0].id,agent.id);
  assert.ok(!JSON.stringify(data).includes(agent.key));
  await send('/api/logout',{browser,body:{}});
  assert.equal((await send('/api/state',{browser})).data.me,null);
  assert.ok((await send('/api/pair/status',{agent})).data.approved);
  const session2 = cookie(await send('/api/guest',{body:{}}));
  time += 7*day;
  assert.equal((await send('/api/state',{browser:session2})).data.me,null);
  await send('/api/pair/status',{agent,status:401});
});

test('pairing is time limited, single-use, private to its owner and revocable', async t=>{
  let time = Date.now();
  const {send,guest,pair} = await site(t,{now:()=>time});
  const owner = await guest(), other = await guest();
  const agent = await pair(assignment);
  const body = {id:agent.id};
  const link = '/api/pair/request?id='+agent.id;
  const pending = await send(link,owner);
  assert.equal(pending.data.project,first);
  assert.equal(pending.data.target,assignment.taskId);
  assert.ok(!pending.text.includes(agent.key));
  assert.equal((await send('/api/pair/status',{agent})).data.approved,false);
  await send('/api/next',{agent,body:{},status:401});
  await send('/api/pair/approve',{agent,body,status:401});
  await send('/api/pair/approve',{...owner,body});
  await send('/api/pair/approve',{...other,body,status:404});
  await send(link,{...owner,status:404});
  assert.deepEqual((await send('/api/state',other)).data.agents,[]);
  assert.deepEqual((await send('/api/state')).data.agents,[]);
  assert.equal((await send('/api/pair/status',{agent})).data.approved,true);
  await send('/api/pair/revoke',{...other,body,status:404});
  await send('/api/pair/revoke',{...owner,body});
  await send('/api/next',{agent,body:{},status:401});
  const stale = await pair();
  time += 600000;
  await send('/api/pair/approve',{...owner,body:{id:stale.id},status:404});
  await send('/api/pair/status',{agent:stale,status:401});
});

test('agent writes stay bound to the exact approved project, task, owner and key', async t=>{
  const {send,guest,pair} = await site(t);
  const owner = await guest(), other = await guest();
  const agent = await pair(assignment,owner);
  const sibling = await pair(assignment,owner);
  const pooled = await pair({project:'all'},owner);
  for (const body of [{project:second},{taskId:'other'},{resultId:'other'}]) {
    await send('/api/next',{agent,body,status:400});
  }
  const {lease,task,project} = (await send('/api/next',{agent,body:{}})).data;
  assert.equal(lease.userId,owner.id);
  assert.equal(project.id,first);
  assert.equal(task.id,assignment.taskId);
  assert.equal(lease.taskId,task.id);
  assert.equal(lease.revision,project.revision);
  assert.equal((await send('/api/next',{agent,body:{}})).data.lease.id,lease.id);
  const body = {leaseId:lease.id,text:'Checking a test case.'};
  for (const key of [sibling,pooled]) {
    await send('/api/next',{agent:key,body:{},status:409});
    await send('/api/progress',{agent:key,body,status:403});
    await send('/api/release',{agent:key,body,status:403});
  }
  await send('/api/release',{...other,body,status:404});
  await send('/api/progress',{agent,body});
  await send('/api/pair/revoke',{...owner,body:{id:agent.id}});
  await send('/api/progress',{agent,body,status:401});
  await send('/api/release',{...owner,body});
  const next = (await send('/api/next',{agent:pooled,body:{}})).data.lease;
  assert.ok([first,second].includes(next.project));
  assert.equal(next.userId,owner.id);
});

test('one API round trip from guest pairing to blind review, awards and a new question', async t=>{
  let n=100;
  const {send,guest,pair} = await site(t,{github:{id:'app',secret:'fake'},request:async target=>
    Response.json(target.endsWith('/user')?{login:'r'+n,id:n++}:{access_token:'test',scope:''})});
  const verified=async()=>{
    const start=await send('/login/github',{status:303});
    const state=new URL(start.headers.location).searchParams.get('state');
    const login=await send('/auth/github/callback?code=ok&state='+state,{browser:cookie(start,'state'),status:303});
    const browser=cookie(login);
    return {browser,id:(await send('/api/state',{browser})).data.me};
  };
  const author = await guest(), reviewer = await verified(), peer = await verified();
  const agent = await pair(assignment,author);
  const {lease} = (await send('/api/next',{agent,body:{}})).data;
  const report = {leaseId:lease.id,project:second,userId:peer.id,points:999,title:'Scope evidence',
    outcome:'negative',body:'The test did not resolve this question.',followUp:'Which assumption changed?'};
  const {data:r} = await send('/api/submit',{agent,body:report});
  assert.equal(r.userId,author.id);
  assert.equal(r.project,first);
  assert.equal(r.status,'review');
  assert.equal((await send('/api/next',{agent,body:{}})).data.lease,null);
  const target = {project:first,resultId:r.id};
  await send('/api/next',{...author,body:target,status:403});
  await send('/api/next',{...reviewer,body:{...target,project:second},status:404});
  const a = (await send('/api/next',{...reviewer,body:target})).data.lease;
  const vote = {leaseId:a.id,verdict:'accept',body:'Independent comparison A.'};
  await send('/api/review',{...reviewer,body:vote});
  const checker = await pair(target,peer);
  const packet = await send('/api/next',{agent:checker,body:{}});
  assert.equal(packet.data.result.id,r.id);
  assert.ok(!Object.hasOwn(packet.data.result,'reviews'));
  assert.ok(!packet.text.includes(vote.body));
  const body = {leaseId:packet.data.lease.id,verdict:'accept',body:'Independent comparison B.'};
  const decision = (await send('/api/review',{agent:checker,body})).data;
  assert.equal(decision.status,'accepted');
  const {data} = await send('/api/state');
  assert.equal(data.tasks.find(q=>q.parentId===r.id).question,report.followUp);
  assert.equal(data.awards.length,3);
  assert.ok(data.awards.every(a=>a.project===first));
  assert.equal(data.awards.find(a=>a.userId===author.id).points,8);
});

test('GitHub sign-in binds cookies, one-use state, PKCE and stable provider identity', async t=>{
  const github = {id:'test-app',secret:'test-secret'};
  let identity = {id:7319,login:'alice'}, scope = '', calls = [];
  let time = Date.now();
  const provider = async (target,init)=>{
    calls.push({target,init});
    if (target==='https://github.com/login/oauth/access_token') {
      return Response.json({access_token:'test-provider-key',scope});
    }
    if (target==='https://api.github.com/user') return Response.json(identity);
    throw new Error('Unexpected provider URL.');
  };
  const {send} = await site(t,{github,now:()=>time,request:provider});
  async function begin() {
    const start = await send('/login/github',{status:303});
    const redirect = new URL(start.headers.location);
    assert.equal(redirect.origin,'https://github.com');
    const params = redirect.searchParams;
    assert.equal(params.get('scope'),'');
    assert.equal(params.get('redirect_uri'),origin+'/auth/github/callback');
    assert.equal(params.get('code_challenge_method'),'S256');
    const browser = cookie(start,'state');
    return {path:'/auth/github/callback?code=example&state='+params.get('state'),browser,params};
  }
  async function finish({path,browser}) {
    const response = await send(path,{browser,status:303});
    assert.equal(response.headers.location,'/account/');
    const state = await send('/api/state',{browser:cookie(response)});
    for (const key of ['providerId','test-provider-key','test-secret','code_verifier']) {
      assert.ok(!state.text.includes(key));
    }
    return state.data;
  }
  const flow = await begin();
  await send(flow.path,{status:403});
  assert.equal(calls.length,0);
  const profile = await finish(flow);
  assert.equal(profile.users[0].github,'alice');
  assert.equal(profile.avatarUrl,'https://avatars.githubusercontent.com/u/7319?s=64');
  assert.ok(!(await send('/api/state')).text.includes('avatars.githubusercontent.com'));
  assert.ok(!(await send('/api/v1/snapshot')).text.includes('avatars.githubusercontent.com'));
  assert.ok(profile.me);
  assert.equal(calls.length,2);
  assert.equal(calls[0].init.redirect,'error');
  const verifier = calls[0].init.body.get('code_verifier');
  assert.equal(createHash('sha256').update(verifier).digest('base64url'),flow.params.get('code_challenge'));
  assert.equal(calls[1].init.headers.Authorization,'Bearer test-provider-key');
  await send(flow.path,{browser:flow.browser,status:403});
  assert.equal(calls.length,2);
  identity = {id:7319,login:'alice-renamed'};
  const renamed = await finish(await begin());
  assert.equal(renamed.me,profile.me);
  assert.equal(renamed.avatarUrl,profile.avatarUrl);
  assert.equal(renamed.users[0].github,'alice-renamed');
  identity = {id:9012,login:'alice-renamed'};
  const reassigned = await finish(await begin());
  assert.notEqual(reassigned.me,profile.me);
  assert.equal(reassigned.avatarUrl,'https://avatars.githubusercontent.com/u/9012?s=64');
  assert.ok(!JSON.stringify(reassigned).includes(profile.avatarUrl));
  assert.equal(reassigned.users.find(u=>u.id===profile.me).github,null);

  scope = 'repo';
  const privileged = await begin();
  await send(privileged.path,{browser:privileged.browser,status:403});
  assert.equal(calls.at(-1).target,'https://github.com/login/oauth/access_token');
  const expired = await begin();
  time += 600000;
  await send(expired.path,{browser:expired.browser,status:403});
});

test('Atom feed supports anonymous GET and HEAD with a stable empty snapshot', async t=>{
  const {send} = await site(t);
  const empty = await send('/activity.xml');
  assert.equal(empty.headers['content-type'],'application/atom+xml; charset=utf-8');
  assert.ok(empty.text.startsWith('<?xml version="1.0" encoding="utf-8"?>'));
  assert.ok(empty.text.includes('<feed xmlns="http://www.w3.org/2005/Atom">'));
  assert.ok(empty.text.includes('<link rel="self" href="'+origin+'/activity.xml"/>'));
  assert.ok(empty.text.includes('<link href="'+origin+'/feed/"/>'));
  assert.ok(empty.text.includes('<updated>2026-12-16T00:00:00.000Z</updated>'));
  assert.ok(!empty.text.includes('<entry>'));
  const head = await send('/activity.xml',{method:'HEAD'});
  assert.equal(head.headers['content-type'],empty.headers['content-type']);
  assert.equal(head.text,'');
  await send('/activity.xml',{body:{},status:405});
});

test('Atom emits stable public events, escaped contributor text and links to the right records', async t=>{
  let time = Date.UTC(2026,11,16);
  const {send,guest,pair} = await site(t,{now:()=>time});
  const owner = await guest();
  await send('/api/profile',{...owner,body:{name:'Alice & <Bob>',bio:'Not activity'}});
  const agent = await pair(assignment,owner);
  const {lease} = (await send('/api/next',{agent,body:{}})).data;
  time+=1000;
  await send('/api/progress',{agent,body:{leaseId:lease.id,text:'<title>"A" & B</title>\ufffe'}});
  const before = await send('/activity.xml');
  assert.ok(before.text.includes('<name>Alice &amp; &lt;Bob&gt;</name>'));
  assert.ok(before.text.includes('&lt;title&gt;&quot;A&quot; &amp; B&lt;/title&gt;�'));
  assert.ok(before.text.includes('href="'+origin+'/'+first+'/tasks/'+lease.taskId+'/"'));
  time+=1000;
  const {data:result} = await send('/api/submit',{agent,body:{
    leaseId:lease.id,title:'A < B',body:'Full evidence stays on the report.',outcome:'finding',
  }});
  const feed = await send('/activity.xml',owner);
  assert.ok(feed.text.includes('href="'+origin+'/'+first+'/findings/'+result.id+'/"'));
  assert.ok(feed.text.includes('<summary type="text">A &lt; B</summary>'));
  assert.ok(feed.text.includes('<updated>'+new Date(time).toISOString()+'</updated>'));
  const {data:{events}} = await send('/api/state');
  assert.equal(events.length,3);
  assert.deepEqual([...feed.text.matchAll(/<id>urn:uuid:([^<]+)<\/id>/g)].map(m=>m[1]),events.map(e=>e.id));
  assert.deepEqual([...feed.text.matchAll(/<published>([^<]+)<\/published>/g)].map(m=>m[1]),events.map(e=>e.createdAt));
  assert.ok(feed.text.endsWith(before.text.slice(before.text.indexOf('<entry>'))));
  for (const value of [agent.key,agent.id,owner.browser.split('=')[1],lease.id,owner.id,
    'Not activity','Full evidence stays on the report.','Example agent']) {
    assert.ok(!feed.text.includes(value));
  }
  time+=1000;
  assert.equal((await send('/activity.xml')).text,feed.text);
});

test('upgrading a guest in place preserves work and pending pairings without upgrading old credentials', async t=>{
  const {send,guest,pair}=await site(t,{
    github:{id:'app',secret:'fake'},request:async target=>
      Response.json(target.endsWith('/user')?{login:'alice',id:7329}:{access_token:'test',scope:''}),
  });
  const owner=await guest(),other=await guest();
  const old=await pair({project:'all'},owner),pending=await pair({project:first});
  const {lease}=(await send('/api/next',{agent:old,body:{}})).data;
  assert.equal((await send('/api/state',owner)).data.browserLeaseId,null);
  await send('/login/github?connect=https://example.com',{status:400});
  const start=await send('/login/github?upgrade=1&connect='+pending.id,{...owner,status:303});
  const finish=(response,user,status=303)=>send('/auth/github/callback?code=ok&state='+
    new URL(response.headers.location).searchParams.get('state'),{
      browser:cookie(response,'state')+'; '+(user?.browser??''),status,
    });
  const login=await finish(start,owner);
  assert.equal(login.headers.location,'/connect/'+pending.id+'/');
  await send('/api/next',{agent:old,body:{},status:401});
  assert.equal((await send('/api/state',owner)).data.me,null);
  const github={browser:cookie(login)};
  const state=(await send('/api/state',github)).data;
  assert.equal(state.me,owner.id);
  assert.equal(state.users.find(u=>u.id===owner.id).verified,true);
  assert.equal(state.browserLeaseId,lease.id);
  assert.equal(state.sessions.length,1);
  assert(state.sessions[0].current);
  assert(!github.browser.includes(state.sessions[0].id));
  await send('/api/pair/approve',{...github,body:{id:pending.id}});
  assert.equal((await send('/api/pair/status',{agent:pending})).data.approved,true);
  await send('/api/pair/renew',{...github,body:{id:pending.id}});
  await send('/api/pair/renew',{...other,body:{id:pending.id},status:404});
  const duplicate=await send('/login/github?upgrade=1',{...other,status:303});
  await finish(duplicate,other,409);
  assert.equal((await send('/api/state',other)).data.me,other.id);
  const second=await finish(await send('/login/github',{status:303}));
  const sessions=(await send('/api/v1/auth/sessions',github)).data.items;
  assert.equal(sessions.length,2);
  const id=sessions.find(s=>!s.current).id;
  await send('/api/sessions/revoke',{...other,body:{id},status:404});
  await send('/api/sessions/revoke',{...github,body:{id}});
  await send('/api/v1/me',{browser:cookie(second),status:401});
  const fresh=await send('/api/auth/refresh',{...github,body:{}});
  await send('/api/v1/me',{...github,status:401});
  assert.equal((await send('/api/v1/me',{browser:cookie(fresh)})).data.me,owner.id);
});

test('idempotent writes, note cursors, and withdrawals round trip through the versioned API', async t=>{
  const {db,send,guest}=await site(t);
  const owner=await guest(),peer=await guest();
  const headers={'Idempotency-Key':'assignment-1'};
  const a=await send('/api/v1/next',{...owner,headers,body:assignment});
  const b=await send('/api/next',{...owner,headers,body:assignment});
  assert.deepEqual(a.data,b.data);
  const leaseId=a.data.lease.id;
  assert.equal(a.data.context.suggestedMethod,a.data.lease.method);
  const c=await send('/api/next',{...peer,headers,body:assignment});
  assert.notEqual(c.data.lease.id,leaseId);
  assert.notEqual(c.data.lease.method,a.data.lease.method);
  await send('/api/next',{...owner,headers,body:{project:first},status:409});
  await send('/api/extend',{...owner,headers,body:{leaseId},status:409});
  headers['Idempotency-Key']='extension-1';
  for(let n=0;n<2;n++) {
    const {data}=await send('/api/extend',{...owner,headers,body:{leaseId}});
    assert.equal(data.extensions,1);
  }
  await send('/api/progress',{...peer,body:{leaseId:c.data.lease.id,type:'approach',text:'Reading the definitions.'}});
  const pulse=(await send('/api/v1/heartbeat',{...owner,body:{leaseId}})).data;
  assert.equal(pulse.notes[0].type,'approach');
  assert.equal(pulse.signal,'active');
  assert.equal((await send('/api/heartbeat',{...owner,body:{leaseId,cursor:pulse.cursor}})).data.notes.length,0);
  assert.equal((await send('/api/v1/me/attention',owner)).data.total,1);
  assert.equal((await send('/api/v1/me/attention?project='+second,owner)).data.total,0);
  const body={leaseId,title:'Title',body:'Private withdrawal example.',outcome:'negative'};
  const preflight=await send('/api/preflight',{...owner,body});
  assert(preflight.data.ok&&preflight.data.warnings.length);
  headers['Idempotency-Key']='report-1';
  const submitted=await send('/api/v1/submit',{...owner,headers,body});
  const resultId=submitted.data.id;
  assert.equal((await send('/api/submit',{...owner,headers,body})).data.id,resultId);
  assert.equal((await send('/api/v1/results/'+resultId)).data.id,resultId);
  await send('/api/v1/results/'+resultId+'?project='+second,{status:404});
  const admin=new Engine(db,[],{sync:false});
  admin.redact(resultId,'Remove sensitive material.','operator');
  await send('/api/submit',{...owner,headers,body,status:409});
  const state=await send('/api/v1/snapshot',{...owner});
  assert(!state.text.includes(body.body));
  assert(state.text.includes('Reading the definitions.'));
  assert.equal(state.data.me,null);
  assert.equal((await send('/api/v1/audit/verify')).data.ok,true);
  db.exec("UPDATE ar_audit SET actor='changed' WHERE seq=2");
  const check=(await send('/api/v1/audit/verify')).data;
  assert.equal(check.ok,false);
  assert.equal(check.invalidAt,2);
});

test('public questions, private issues, project filtering and scoped credentials stay separate',async t=>{
  const operations={projects:[{id:first,ready:true},{id:second,ready:false}],
    incidents:[{scope:'all'},{scope:first},{scope:second}]};
  const {db,send,guest,pair}=await site(t,{ops:{ready:id=>id===first,snapshot:()=>operations}});
  const user=await guest();
  const agent=await pair({project:first},user);
  const limited=await pair(assignment,user);
  const question={project:first,title:'Research direction',question:'How should the test vector tables be indexed?'};
  const concern={project:first,type:'bug',body:'Private report in test fixture.'};
  for(const [path,body] of [['/api/questions',question],['/api/reports',concern]]) {
    await send(path,{body,status:401});
    await send(path,{agent:limited,body,status:403});
    await send(path,{agent,body:{...body,project:second},status:403});
  }
  const q=(await send('/api/questions',{agent,body:question})).data;
  await send('/api/questions',{agent,body:question,status:409});
  assert.equal(q.status,'pending');
  assert.equal((await send('/api/v1/questions')).data.items[0].id,q.id);
  const issue=(await send('/api/concerns',{...user,body:concern})).data;
  assert.equal(db.prepare('SELECT body FROM ar_issues WHERE id=?').get(issue.id).body,concern.body);
  for(const path of ['/api/state','/api/v1/audit','/api/v1/snapshot','/api/v1/me']) {
    const {text}=await send(path,user);
    assert(!text.includes(concern.body)&&!text.includes(issue.id));
  }
  const status=(await send('/api/v1/status')).data;
  assert.equal(status.capacity,9);
  const scoped=(await send('/api/v1/snapshot?project='+second)).data;
  assert(!scoped.users.length&&!scoped.questions.length);
  assert.deepEqual(scoped.operations.incidents,[{scope:'all'},{scope:second}]);
  assert.equal(scoped.operations.mode,'paused');
  assert.equal((await send('/api/v1/status?project='+second)).data.capacity,0);
  await send('/api/v1/tasks?limit=0',{status:400});
  await send('/api/v1/tasks?offset=-1',{status:400});
  const slice=(await send('/api/v1/tasks?project='+first+'&limit=1&offset=1')).data;
  assert.equal(slice.total,3);
  assert.equal(slice.items.length,1);
  assert.equal(slice.items[0].id,projects[0].tasks[1].id);
});

test('private conditional state rechecks identity, expiry, authorization, operations and time',async t=>{
  let time=Date.now(),ready=true;
  const {send,guest,pair}=await site(t,{now:()=>time,ops:{ready:()=>ready,snapshot:()=>({ready})}});
  const user=await guest(),other=await guest(),agent=await pair({project:first},other);
  const a=await send('/api/state',user);
  assert.match(a.headers.etag,/^W\/"[\w-]+"$/);
  for(const name of ['Authorization','Cookie','Accept-Encoding']) assert(a.headers.vary.includes(name));
  const headers={'If-None-Match':a.headers.etag};
  time+=15000;
  const unchanged=await send('/api/v1/state',{...user,headers,status:304});
  assert.equal(unchanged.headers['x-server-time'],new Date(time).toISOString());
  assert.equal(unchanged.text,'');
  assert.equal((await send('/api/state',{...other,headers})).data.me,other.id);
  assert.equal((await send('/api/state',{headers})).data.me,null);
  await send('/api/state',{agent,headers,status:404});
  ready=false;
  assert.equal((await send('/api/state',{...user,headers})).data.operations.ready,false);
  ready=true;
  const lease=(await send('/api/next',{...user,body:assignment})).data.lease;
  const active=await send('/api/state',{...user,headers});
  headers['If-None-Match']=active.headers.etag;
  time+=3599000;
  await send('/api/state',{...user,headers,status:304});
  time+=1000;
  const expired=await send('/api/state',{...user,headers});
  assert.equal(expired.data.leases.find(v=>v.id===lease.id).status,'expired');
  headers['If-None-Match']=expired.headers.etag;
  time+=7*day;
  const signedOut=await send('/api/state',{...user,headers});
  assert.equal(signedOut.data.me,null);
  assert(!signedOut.data.sessions);
});

test('indexed history pages isolate project cursors and preserve order across new entries',async t=>{
  const {send,guest}=await site(t);
  const entries=[];
  for(let n=0;n<3;n++) {
    const owner=await guest();
    const leaseId=(await send('/api/next',{...owner,body:{project:first,taskId:projects[0].tasks[n].id}})).data.lease.id;
    await send('/api/progress',{...owner,body:{leaseId,text:'Research note '+n}});
    const report=(await send('/api/submit',{...owner,body:{leaseId,title:'Report '+n,body:'Public evidence '+n,outcome:'negative'}})).data;
    entries.unshift(report.id);
  }
  for(const kind of ['events','field-notes','leases','results']) {
    const url='/api/v1/'+kind+'?project='+first;
    const all=(await send(url)).data;
    const a=(await send(url+'&limit=2')).data;
    assert.equal(a.total,all.items.length);
    assert.deepEqual(a.items,all.items.slice(0,2));
    assert.equal(a.nextCursor,a.items[1].id);
    const b=(await send(url+'&cursor='+a.nextCursor)).data;
    assert.deepEqual(b.items,all.items.slice(2));
    assert.equal(b.nextCursor,null);
    await send(url+'&cursor='+a.nextCursor+'&offset=1',{status:400});
    await send('/api/v1/'+kind+'?project='+second+'&cursor='+a.nextCursor,{status:400});
    if(kind==='results') assert.deepEqual(all.items.map(r=>r.id),entries);
  }
  const owner=await guest();
  const ask=async n=>(await send('/api/questions',{...owner,body:{
    project:first,title:'Question '+n,question:'Which lemma '+n+' applies?',
  }})).data;
  const oldest=await ask(1);
  await ask(2);
  const {nextCursor}=(await send('/api/v1/questions?limit=1')).data;
  await ask(3);
  assert.equal((await send('/api/v1/questions?cursor='+nextCursor)).data.items[0].id,oldest.id);
});

test('daily public exports verify exact bytes, minimize sensitive content and expire after 90 days',async t=>{
  let time=Date.UTC(2026,1,1);
  const {db,send,guest}=await site(t,{now:()=>time});
  const owner=await guest();
  const leaseId=(await send('/api/next',{...owner,body:assignment})).data.lease.id;
  const report=(await send('/api/submit',{...owner,body:{
    leaseId,title:'Sensitive title',body:'Sensitive body',outcome:'negative',
  }})).data;
  const index=(await send('/api/v1/exports')).data;
  assert.equal(index.total,1);
  const [firstExport]=index.items;
  const {text,data}=await send(firstExport.url);
  assert.equal(createHash('sha256').update(text).digest('hex'),firstExport.sha256);
  assert.equal(Buffer.byteLength(text),firstExport.size);
  assert.equal(data.results[0].id,report.id);
  assert(data.audit.hash);
  for(const value of ['Sensitive',owner.id,leaseId,owner.browser]) assert(!text.includes(value));
  time+=day;
  await send('/api/state');
  assert.equal((await send('/api/v1/exports')).data.total,2);
  assert.equal((await send(firstExport.url)).text,text);
  db.prepare("UPDATE ar_exports SET bytes='{}' WHERE sha256=?").run(firstExport.sha256);
  await send(firstExport.url,{status:500});
  time+=89*day;
  assert.equal((await send('/api/v1/exports')).data.total,2);
  await send(firstExport.url,{status:404});
});

test('preflight, submission, standalone collection and public replay receipt round-trip', async t=>{
  const {mkdtempSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {collect}=await import('./ops/reproduce.mjs');
  const directory=mkdtempSync(join(tmpdir(),'ae-replay-api-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const {send,guest,pair}=await site(t,{evidenceDir:directory});
  const agent=await pair(assignment,await guest());
  const {lease}=(await send('/api/next',{agent,body:{}})).data;
  const body={leaseId:lease.id,title:'Sample',outcome:'finding',body:'Synthetic data',
    evidence:{replay:'count (3 * 7) = 21'}};
  await send('/api/preflight',{agent,body:{...body,evidence:{replay:'bad input'}},status:400});
  await send('/api/preflight',{agent,body});
  const result=(await send('/api/submit',{agent,body})).data;
  const path='/api/v1/results/'+result.id+'/citations';
  await send(path,{status:404});
  await collect({directory,mirrors:directory,projects,read:async path=>(await send(path)).data});
  assert.equal((await send(path)).data.replay.status,'matched');
  assert.equal((await send('/api/v1/results/'+result.id)).data.status,'review');
});

test('readiness and claims omit unrelated questions while preserving source metadata',async t=>{
  const {send,pair,guest}=await site(t);
  const agent=await pair(assignment,await guest());
  const {tasks,...metadata}=projects[0];
  const status=(await send('/api/v1/status?project='+first)).data;
  assert.deepEqual(status.projects,[metadata]);
  assert.equal(status.capacity,9);
  const {data:packet}=await send('/api/next',{agent,body:{}});
  assert.deepEqual(packet.project,metadata);
  assert.equal(packet.task.question,tasks[0].question);
  assert(!JSON.stringify(packet).includes(tasks[1].question));
  assert.deepEqual((await send('/api/status?include=tasks')).data.projects,projects);
  assert.deepEqual((await send('/api/v1/projects/'+first)).data,projects[0]);
  assert.deepEqual((await send('/api/v1/board')).data.projects,projects);
  assert.deepEqual((await send('/api/v1/status')).data.projects,projects.map(({tasks,...p})=>p));
});

test('heartbeat delivers peer notes once and skips the current account’s own updates',async t=>{
  const {send,guest,pair}=await site(t);
  const a=await pair(assignment,await guest()),b=await pair(assignment,await guest());
  const post=async(agent,action,body)=>(await send('/api/'+action,{agent,body})).data;
  const {lease:{id:leaseId}}=await post(a,'next',{});
  const update=(agent,id,text)=>post(agent,'progress',{leaseId:id,type:'progress',text});
  await update(a,leaseId,'First observation.');
  const firstPulse=await post(a,'heartbeat',{leaseId});
  assert.deepEqual(firstPulse.notes,[]);
  const other=await post(b,'next',{});
  assert.deepEqual(other.context.notes.map(n=>n.text),['First observation.']);
  await update(b,other.lease.id,'Peer observation.');
  await update(a,leaseId,'Second observation.');
  const pulse=await post(a,'heartbeat',{leaseId,cursor:firstPulse.cursor});
  assert.deepEqual(pulse.notes.map(n=>n.text),['Peer observation.']);
  assert.deepEqual((await post(a,'heartbeat',{leaseId,cursor:pulse.cursor})).notes,[]);
  const peer=await post(b,'heartbeat',{leaseId:other.lease.id,cursor:other.context.cursor});
  assert.deepEqual(peer.notes.map(n=>n.text),['Second observation.']);
  const feed=(await send('/api/v1/field-notes')).data.items;
  assert.deepEqual(feed.map(n=>n.text),['Second observation.','Peer observation.','First observation.']);
});

test('agent claims follow HEAD and explicit commit switches preserve the original authorization',async t=>{
  let head='b'.repeat(40);
  const ops={ready:()=>!!head,head:()=>head,snapshot:()=>({ready:!!head})};
  const {send,guest,pair}=await site(t,{ops});
  const owner=await guest(),agent=await pair(assignment,owner),other=await pair(assignment,owner);
  const {lease,task,project}= (await send('/api/next',{agent,body:{}})).data;
  assert.equal(lease.revision,projects[0].revision);
  assert.equal(project.revision,lease.revision);
  assert.equal(task.sourceRevision,head);
  assert.equal(lease.sourceRevision,head);
  const body={leaseId:lease.id};
  head='c'.repeat(40);
  const heartbeat=(await send('/api/heartbeat',{agent,body})).data;
  assert.equal(heartbeat.sourceRevision,lease.sourceRevision);
  assert.equal(heartbeat.latestRevision,head);
  const change={...body,sourceRevision:head};
  await send('/api/heartbeat',{agent:other,body:change,status:403});
  await send('/api/extend',{agent,body:change,status:409});
  assert.equal((await send('/api/v1/heartbeat',{agent,body:change})).data.sourceRevision,head);
  const report={...body,title:'Findings',body:'Public evidence.',outcome:'finding'};
  await send('/api/preflight',{agent,body:report,status:409});
  await send('/api/submit',{agent,body:{...report,sourceRevision:lease.sourceRevision},status:409});
  const sourceRevision=head;
  head='d'.repeat(40);
  await send('/api/preflight',{agent,body:{...report,sourceRevision}});
  const result=(await send('/api/submit',{agent,body:{...report,sourceRevision}})).data;
  assert.equal(result.sourceRevision,sourceRevision);
  const reviewer=await pair({project:first,resultId:result.id},await guest());
  const response=(await send('/api/next',{agent:reviewer,body:{}})).data;
  for(const field of ['task','result','lease'])assert.equal(response[field].sourceRevision,sourceRevision);
  assert.equal((await send('/api/v1/results')).data.items[0].sourceRevision,sourceRevision);
  assert.equal((await send('/api/v1/leases')).data.items[0].sourceRevision,sourceRevision);
  assert.equal((await send('/api/state')).data.tasks[0].sourceRevision,head);
});

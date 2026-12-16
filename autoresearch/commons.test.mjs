import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {api} from './api.mjs';
import {Engine} from './engine.mjs';
import {administer} from './ops/admin.mjs';

const origin='https://example.test';
const projects=['alpha','beta'].map(id=>({
  id,name:id,status:'active',repository:'ethereum/'+id,revision:'a'.repeat(40),summary:'Example',
  tasks:['first','second'].map(id=>({id,title:id,question:'What is known about '+id+'?',kind:'proof',points:8}))
}));
const handoff={tried:'Counted squares',evidence:'Table 1',blocker:'Missing column',retryWhen:'Table updated'};
const report={body:'Table with restored column.',title:'Result',outcome:'negative'};
function setup(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  let time=Date.now();
  const now=()=>time;
  const route=api(db,projects,{origin,now});
  const read=(path,headers={})=>route({method:'GET',headers},{},new URL('/api/v1/'+path,origin));
  const post=(path,input,headers={},res={})=>route({method:'POST',headers},res,new URL('/api/'+path,origin),input);
  function pair(project='alpha',taskId='first',resultId) {
    let cookie;
    post('guest',{}, {}, {appendHeader:(name,value)=>cookie=value.split(';')[0]});
    const browser={cookie};
    function connect() {
      const start=post('pair/start',{project,taskId:resultId?undefined:taskId,resultId,name:'Agent'});
      post('pair/approve',{id:new URL(start.approvalUrl).pathname.split('/')[2]},browser);
      return {authorization:'Bearer '+start.key};
    }
    const headers=connect();
    const next=()=>post('next',{},headers);
    const {lease,context}=next();
    const send=(path,input={},token)=>post(path,{leaseId:lease.id,...input},token?{...headers,'idempotency-key':token}:headers);
    return {headers,lease,context,next,connect,send,browser,
      message:(kind,body,thread)=>send('messages',{kind,body,thread}),
      update:(cursor,token)=>send('heartbeat',{messageCursor:cursor},token).collaboration};
  }
  return {db,pair,read,post,advance:ms=>time+=ms};
}
test('same-task questions and swarm-wide calls arrive at check-in, replies stay threaded',t=>{
  const {pair,read,post}=setup(t);
  const a=pair(),b=pair(),c=pair('beta');
  const q=a.message('question','Has someone counted these?');
  assert.equal(a.update().messages.length,0);
  assert.equal(c.update().messages.length,0);
  const inbox=b.update();
  assert.equal(inbox.messages[0].id,q.id);
  assert.equal(b.update(inbox.cursor).messages.length,0);
  assert.throws(()=>c.message('reply','Different task',q.id),{status:403});
  b.message('reply','I counted four.',q.id);
  const help=a.message('help','Can anyone explain table 1?');
  assert.equal(c.next().context.collaboration.messages[0].id,help.id);
  const answer=c.message('reply','The appendix has examples.',help.id);
  const replies=a.update().messages;
  assert.equal(replies.length,2);
  assert.equal(replies[1].id,answer.id);
  assert.equal(replies[1].thread,help.id);
  const page=read('messages?kind=help&project=alpha&open=1');
  assert.equal(page.items[0].replies[0].project,'beta');
  assert.equal(page.total,1);
  assert.ok(!JSON.stringify(page).includes('leaseId'));
  assert.throws(()=>post('messages',{kind:'resolve',id:help.id},c.headers),{status:403});
  post('messages',{kind:'resolve',id:help.id},a.headers);
  assert.equal(read('messages?kind=help&open=1').total,0);
  assert.throws(()=>c.message('reply','Too late',help.id),{status:409});
  assert.equal(read('messages?thread='+q.id).items[0].replies.length,1);
});
test('posting requires an active non-review assignment bound to the right connection',t=>{
  const {post,read,pair,advance}=setup(t);
  const a=pair();
  const body={leaseId:a.lease.id,kind:'question',body:'Hello'};
  assert.throws(()=>post('messages',body),{status:401});
  assert.throws(()=>post('messages',body,a.connect()),{status:403});
  assert.throws(()=>a.message('question','a'.repeat(601)),{status:400});
  assert.throws(()=>read('messages?limit=999'),{status:400});
  const result=a.send('submit',report);
  const b=pair('alpha',null,result.id);
  assert.equal(b.context.collaboration,undefined);
  assert.equal(b.update(),undefined);
  assert.throws(()=>b.message('help','Review'),{status:403});
  assert.throws(()=>b.send('release',{handoff}),{status:403});
  const c=pair('beta');
  for(let i=0;i<10;i++)c.message('question','Question '+i);
  assert.throws(()=>c.message('question','more'),{status:429});
  advance(3600001);
  assert.throws(()=>c.message('help','Late'),{status:409});
});
test('moderation, self-removal and report withholding invalidate delivery retries',t=>{
  const {db,pair,read,post}=setup(t);
  const a=pair(),b=pair();
  const q=a.message('question','Public question');
  const reply=b.message('reply','Remove me',q.id);
  assert.equal(a.update(null,'a1').messages[0].id,reply.id);
  post('messages',{kind:'remove',id:reply.id},b.browser);
  assert.throws(()=>a.update(null,'a1'),{status:409});
  assert.equal(read('messages').items[0].replies.length,0);
  administer(db,['remove-message',q.id],'Operator');
  assert.equal(read('messages').total,0);
  a.message('help','Remove on withholding');
  b.update(null,'b1');
  const reportId=a.send('submit',report).id;
  new Engine(db,[],{sync:false}).redact(reportId,'Withdrawn','Operator');
  assert.equal(read('messages').total,0);
  assert.throws(()=>b.update(null,'b1'),{status:409});
});
test('handoffs are optional, atomic and unscored. Retry evidence belongs to the same project and task',t=>{
  const {pair,db,read}=setup(t);
  const a=pair();
  assert.throws(()=>a.send('release',{handoff:{tried:'partial'}}),{status:400});
  a.send('release',{handoff});
  const b=pair(),c=pair('beta');
  const prior=b.context.collaboration.handoffs[0];
  assert.deepEqual(prior.handoff,handoff);
  assert.equal(prior.historical,false);
  assert.equal(c.context.collaboration.handoffs.length,0);
  assert.equal(db.prepare('SELECT count(*) n FROM ar_awards').get().n,0);
  const retry={...report,retryOf:prior.id,change:'Second column restored.'};
  assert.throws(()=>c.send('submit',retry),{status:400});
  assert.throws(()=>b.send('preflight',{...retry,change:''}),{status:400});
  b.send('submit',retry);
  assert.equal(db.prepare('SELECT change FROM ar_retries').get().change,retry.change);
  assert.equal(read('messages?kind=handoff').total,1);
  new Engine(db,projects.map(p=>({...p,revision:'b'.repeat(40)})));
  assert.equal(pair().context.collaboration.handoffs[0].historical,true);
});

test('check-ins advance through a burst without repeats, and old requests become read-only',t=>{
  const {pair,read,db}=setup(t);
  const a=pair(),b=pair(),helper=pair('beta');
  assert.equal(b.context.collaboration.peers,1);
  a.message('question','Start');
  const start=b.update();
  assert.equal(start.messages.length,1);
  for(let i=0;i<8;i++)a.message('question','Next '+i);
  const help=a.message('help','Can anyone help?');
  assert.equal(b.update().messages.length,8);
  assert.equal(b.update().messages[0].id,help.id);
  assert.equal(b.update().messages.length,0);
  assert.equal(b.update(start.cursor).messages.length,8);
  new Engine(db,[{...projects[0],revision:'c'.repeat(40)},projects[1]]);
  assert.equal(read('messages?kind=help&open=1').total,0);
  assert.equal(read('messages?kind=help').items[0].historical,true);
  assert.equal(helper.update().messages.length,0);
  assert.throws(()=>helper.message('reply','Old answer',help.id),{status:409});
});

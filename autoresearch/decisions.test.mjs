import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {api} from './api.mjs';
import {Engine} from './engine.mjs';
import {decisions} from './decisions.mjs';
import {administer} from './ops/admin.mjs';

const origin='https://example.test';
const revision='a'.repeat(40),project='alpha',taskId='first';
const projects=[project,'beta'].map(id=>({
  id,name:id,status:'active',repository:'ethereum/'+id,revision,summary:'Example',steward:'Nominated',
  tasks:[taskId,'second'].map(id=>({id,title:id,question:'What is known about '+id+'?',kind:'proof',points:8}))
}));
const ask={project,revision,taskId,question:'Which data set?',options:['Original','Supplement'],evidence:'The appendix lists both.'};
const ruling={choice:2,reason:'The appendix corrects the example.'};
const confirm=['steward',project,revision,'Reviewer','101'];
const hash=value=>createHash('sha256').update(value).digest('base64url');

function setup(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  let time=Date.now();
  const now=()=>time,advance=ms=>{time+=ms;};
  const route=api(db,projects,{origin,now});
  const engine=new Engine(db,[],{now,sync:false});
  for(const [id,github,provider] of [['author','Author','100'],['steward','Reviewer','101'],['operator','Operator','102'],
    ['guest',null,null],['nominated','Nominated','103']]) {
    db.prepare("INSERT INTO users(id,name,github,providerId,createdAt,bio) VALUES(?,?,?,?,?,'')")
      .run(id,id,github,provider,new Date(time).toISOString());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(id),id,time+86400000);
  }
  const ops=args=>administer(db,args,'Operator');
  const call=(path,body,headers={})=>route({method:body?'POST':'GET',headers},{},new URL('/api/'+path,origin),body);
  return {db,engine,council:decisions(db,now),advance,ops,call};
}

test('Only host confirmation of a verified immutable identity enables a browser ruling',t=>{
  const {db,council,ops,advance}=setup(t);
  const {id}=council.ask('author',null,ask);
  const act=(who,agent=null,fields={})=>council.rule(who,agent,{id,...ruling,...fields});
  assert.throws(()=>act('nominated'),{status:403});
  assert.throws(()=>act('steward'),{status:403});
  assert.throws(()=>administer(db,confirm),{status:403});
  assert.throws(()=>ops([...confirm.slice(0,-1),'103']),{status:400});
  const steward=ops(confirm);
  assert(steward.confirmedAt);
  assert.equal(steward.github,'Reviewer');
  assert.equal(ops(['decisions',project]).items[0].id,id);
  assert.throws(()=>act('steward',{id:'agent'}),{status:403});
  assert.throws(()=>act('steward',null,{choice:3}),{status:400});
  db.exec("UPDATE users SET github=NULL WHERE id='steward'; UPDATE users SET github='Reviewer' WHERE id='nominated'");
  assert.throws(()=>act('nominated'),{status:403});
  assert.throws(()=>act('steward'),{status:403});
  db.exec("UPDATE users SET github='NewLogin' WHERE id='steward'");
  advance(120000);
  const record=act('steward');
  assert.equal(record.answer,'Supplement');
  assert.equal(record.ruledBy,'NewLogin');
  assert.equal(record.role,'steward');
  assert.equal(record.waitSeconds,120);
  assert.throws(()=>act('steward'),{status:409});
  assert.throws(()=>ops(['rule',id,'1','A second ruling']),{status:409});
  ops(['unsteward',project,revision]);
  assert.equal(council.list().stewards.length,0);
  assert(ops(['verify']).ok);
  assert(!JSON.stringify(db.prepare('SELECT * FROM ar_audit').all()).includes(ask.evidence));
});

test('Revision and task boundaries apply to steward grants, pending requests and assignment context',t=>{
  const {db,council,ops}=setup(t);
  ops(confirm);
  const add=taskId=>council.ask('author',null,{...ask,taskId}).id;
  const first=add(taskId),all=add(null),pending=add('second');
  for(const id of [first,all])assert.equal(ops(['rule',id,'1','Use the cited version.']).role,'operator');
  const assignment={project,revision,taskId};
  assert.equal(council.rulings(assignment).length,2);
  assert.equal(council.rulings({...assignment,taskId:'second'})[0].id,all);
  assert.deepEqual(council.rulings({...assignment,project:'beta'}),[]);
  assert.deepEqual(council.rulings({...assignment,resultId:'independent'}),[]);
  const next='b'.repeat(40);
  new Engine(db,projects.map(p=>({...p,revision:next})));
  assert.equal(council.list().total,0);
  assert.equal(council.list().stewards.length,0);
  assert.equal(council.list(new URLSearchParams({project,revision})).total,3);
  assert.deepEqual(council.rulings(assignment),[]);
  assert.deepEqual(council.rulings({...assignment,revision:next}),[]);
  assert.throws(()=>ops(['rule',pending,'1','No longer current']),{status:409});
  assert.throws(()=>council.ask('author',null,ask),{status:409});
  const {id}=council.ask('author',null,{...ask,revision:next});
  assert.throws(()=>council.rule('steward',null,{id,...ruling}),{status:403});
});

test('Requests require a verified browser or the matching live non-review credential',t=>{
  const {db,council,engine,advance}=setup(t);
  const agent={id:'one',project:'all',userId:'guest'};
  const lease=engine.next('guest',project,{taskId});
  db.prepare('INSERT INTO assignment_keys VALUES(?,?)').run(lease.id,agent.id);
  const request=(who,connection,fields={})=>council.ask(who,connection,{...ask,leaseId:lease.id,...fields});
  assert.throws(()=>request('guest',null),{status:403});
  assert.throws(()=>request('guest',{...agent,id:'other'}),{status:403});
  assert.throws(()=>request('author',agent),{status:403});
  for(const fields of [{project:'beta'},{taskId:'second'},{taskId:null},{revision:'b'.repeat(40)}])
    assert.throws(()=>request('guest',agent,fields),{status:403});
  assert.equal(request('guest',agent).status,'pending');
  advance(3600000);
  assert.throws(()=>request('guest',agent),{status:403});
  const source=engine.next('author',project,{taskId:'second'});
  const report=engine.submit('author',source.id,{title:'Example',body:'Public evidence.',outcome:'negative'});
  const review=engine.next('guest',project,{resultId:report.id});
  db.prepare('INSERT INTO assignment_keys VALUES(?,?)').run(review.id,agent.id);
  assert.throws(()=>request('guest',agent,{taskId:'second',leaseId:review.id}),{status:403});
});

test('Input limits and repeat counting protect the queue without counting retries',t=>{
  const {council}=setup(t);
  const submit=fields=>council.ask('author',null,{...ask,...fields});
  for(const fields of [{options:['One']},{options:['same','SAME']},{question:'\n'},{evidence:'x'.repeat(1001)}])
    assert.throws(()=>submit(fields),{status:400});
  const {id}=submit({});
  assert.equal(submit({}).requests,1);
  const repeated=council.ask('nominated',null,{...ask,question:'WHICH  data set?'});
  assert.equal(repeated.id,id);
  assert.equal(repeated.requests,2);
  assert(repeated.duplicate);
  for(let i=1;i<5;i++)submit({question:'Request '+i});
  assert.throws(()=>submit({question:'Over quota'}),{status:429});
  assert.throws(()=>council.list(new URLSearchParams('limit=500')),{status:400});
  const page=council.list(new URLSearchParams('limit=2&offset=2'));
  assert.equal(page.items.length,2);
  assert.equal(page.total,5);
});

test('Public read and authenticated decision APIs, including assignment delivery',t=>{
  const {call,ops}=setup(t);
  const browser={cookie:'__Host-ar_session=author'},steward={cookie:'__Host-ar_session=steward'};
  assert.equal(call('decisions').total,0);
  assert.throws(()=>call('decisions',ask),{status:401});
  const start=call('pair/start',{project,taskId,name:'Agent'});
  const agent={authorization:'Bearer '+start.key};
  call('pair/approve',{id:new URL(start.approvalUrl).pathname.split('/')[2]},browser);
  const {lease}=call('next',{},agent);
  const {id}=call('v1/decisions',{...ask,leaseId:lease.id},{...agent,'idempotency-key':'my-request'});
  ops(confirm);
  const pending=call('v1/decisions?project=alpha&taskId=first&status=pending');
  assert.equal(pending.items[0].id,id);
  assert(!JSON.stringify(pending).includes('providerId'));
  assert.throws(()=>call('decisions/rule',{id,...ruling},agent),{status:403});
  call('decisions/rule',{id,...ruling},steward);
  assert.equal(call('decisions?status=ruled').items[0].answer,'Supplement');
  assert.equal(call('next',{},agent).context.rulings[0].id,id);
  assert.equal(call('heartbeat',{leaseId:lease.id},agent).rulings[0].id,id);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { Engine } from './engine.mjs';

const task = { id:'same', title:'Example', question:'What is known?', kind:'proof', points:8 };
const first = { id:'a', name:'A', summary:'Project A', repository:'ethereum/a',
  revision:'a'.repeat(40), status:'active', tasks:[task] };
const second = { ...first, id:'b', repository:'ethereum/b', tasks:[task,
  { ...task, id:'extra', question:'What is unknown?', kind:'replication', points:5 }] };
const catalog = [first, second, { ...first, id:'c', status:'paused' }];
const report = { title:'Evidence', body:'A < B.\nSee Appendix A.', outcome:'negative' };
const accept = { verdict:'accept', body:'Checked separately.' };
const revise = { verdict:'revise', body:'Missing evidence.' };

function setup(t, projects=catalog, options={}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return new Engine(db, projects, {verified:()=>true,...options});
}

function submit(e, project='a', fields={}) {
  const lease = e.next('author',project,{taskId:task.id});
  return e.submit('author',lease.id,{ ...report, ...fields });
}

function vote(e, result, reviewer, choice=accept) {
  const lease = e.next(reviewer,result.project,{resultId:result.id});
  return e.review(reviewer,lease.id,choice);
}

test('global selection draws the eligible project first and scoped work never spills', t => {
  let n = 0;
  const e = setup(t,catalog,{random:()=>n/100});
  const counts = {a:0,b:0};
  for (; n<100; n++) {
    const lease = e.next('u','all');
    counts[lease.project]++;
    e.release('u',lease.id);
  }
  assert.deepEqual(counts,{a:50,b:50});
  n = 0;
  assert.equal(e.next('u','c'),null);
  const a = e.next('u','a');
  assert.ok(e.next('u2','a'));
  assert.ok(e.next('u3','a'));
  assert.equal(e.next('v','a'),null);
  assert.equal(e.next('v','all').project,'b');
  assert.deepEqual(e.next('u','all'),a);
  assert.throws(()=>e.next('u','b'),{status:409});
  assert.throws(()=>e.next('w','all',{taskId:task.id}),{status:400});
  assert.throws(()=>e.next('w','missing'),{status:404});
  assert.equal(e.next('w','a',{taskId:'extra'}),null);
  assert.deepEqual(e.snapshot().tasks.map(t=>t.status),['leased','open','open','paused']);
});

test('idempotency keys bind both selection and account, including an empty response', t => {
  const e = setup(t);
  const request = {taskId:task.id,requestId:'retry'};
  const lease = e.next('u','a',request);
  assert.deepEqual(e.next('u','a',request),lease);
  assert.ok(e.next('u2','a'));
  assert.ok(e.next('u3','a'));
  assert.equal(e.next('v','a',request),null);
  assert.throws(()=>e.next('u','b',request),{status:409});
  const released = e.release('u',lease.id);
  assert.equal(released.status,'released');
  assert.deepEqual(e.release('u',lease.id),released);
  assert.deepEqual(e.next('u','a',request),released);
  assert.equal(e.next('v','a',request),null);
  assert.deepEqual(e.snapshot().events.map(v=>v.type),['release','claim','claim','claim']);
  assert.ok(e.next('v','a'));
});

test('one hour of silence or three hours without progress returns a slot', t => {
  let now=0;
  const e=setup(t,catalog,{now:()=>now});
  const proof=e.next('u','a');
  const short=e.next('v','b',{taskId:'extra'});
  const hour=3600000;
  assert.equal(Date.parse(proof.expiresAt),48*hour);
  assert.equal(Date.parse(short.expiresAt),24*hour);
  for(now=hour/2;now<3*hour;now+=hour/2) e.heartbeat('u',proof.id);
  assert.throws(()=>e.progress('v',short.id,'Work'),{status:409});
  assert.throws(()=>e.submit('u',proof.id,report),{status:409});
  assert.equal(e.snapshot().events.filter(v=>v.type==='expire').length,2);
  assert.ok(e.next('v','b',{taskId:'extra'}));
});

test('extension and grace are bounded and apply to one lease only', t=>{
  let now=0;
  const e=setup(t,catalog,{now:()=>now});
  const l=e.next('u','b',{taskId:'extra'});
  const hour=3600000;
  for(let i=1;i<=4;i++) {
    const updated=e.heartbeat('u',l.id,true);
    assert.equal(updated.extensions,i);
    assert.equal(Date.parse(updated.hardDeadline),hour*(24+12*i));
  }
  assert.throws(()=>e.heartbeat('u',l.id,true),{status:409});
  for(now=hour/2;now<72*hour;now+=hour/2) e.progress('u',l.id,'Documenting checks');
  assert.equal(Date.parse(e.heartbeat('u',l.id).expiresAt),73*hour);
  assert.throws(()=>e.progress('u',l.id,'More work'),{status:409});
  const r=e.submit('u',l.id,report);
  const review=e.next('w','b');
  assert.equal(review.resultId,r.id);
  now+=hour;
  assert.throws(()=>e.review('w',review.id,accept),{status:409});
  assert.equal(e.next('x','b').resultId,r.id);
});

test('ownership, plain text, workflow type and duplicate submission checks precede writes', t => {
  const e = setup(t);
  const lease = e.next('u','a');
  assert.throws(()=>e.next('','a'),{status:401});
  assert.throws(()=>e.release('other',lease.id),{status:404});
  assert.throws(()=>e.submit('other',lease.id,report),{status:404});
  assert.throws(()=>e.progress('other',lease.id,'Work'),{status:404});
  assert.throws(()=>e.review('u',lease.id,accept),{status:409});
  for (const text of ['',42,[],{},'too\nlong','\0','\u202e','\udbff','a'.repeat(501)]) {
    assert.throws(()=>e.progress('u',lease.id,text),{status:400});
  }
  for (const bad of [{title:''},{body:[]},{followUp:'a'.repeat(451)},{outcome:'accepted'}]) {
    assert.throws(()=>e.submit('u',lease.id,{...report,...bad}),{status:400});
  }
  const r = e.submit('u',lease.id,report);
  assert.deepEqual(e.submit('u',lease.id,report),r);
  assert.throws(()=>e.submit('u',lease.id,{...report,outcome:'finding'}),{status:409});
  assert.throws(()=>e.release('u',lease.id),{status:409});
  const review = e.next('v','a');
  assert.throws(()=>e.submit('v',review.id,report),{status:409});
  assert.throws(()=>e.review('v',review.id,{...accept,verdict:'other'}),{status:400});
  assert.throws(()=>e.review('other',review.id,accept),{status:404});
  assert.deepEqual(e.snapshot().events.map(v=>v.type),['claim','submit','claim']);
});

test('split review needs a third independent vote and scores accepted negatives once', t => {
  const e = setup(t);
  const r = submit(e);
  const target = {resultId:r.id};
  assert.throws(()=>e.next('author','a',target),{status:403});
  assert.equal(e.next('author','a'),null);
  assert.equal(e.next('v','b',target),null);
  const l = e.next('v','a',target);
  assert.equal(e.next('w','a',target),null);
  const one = e.review('v',l.id,accept);
  assert.deepEqual(e.review('v',l.id,accept),one);
  assert.throws(()=>e.review('v',l.id,revise),{status:409});
  assert.throws(()=>e.next('v','a',target),{status:403});
  assert.equal(vote(e,r,'w',revise).status,'review');
  assert.deepEqual(e.snapshot().awards,[]);
  const final = vote(e,r,'x');
  assert.equal(final.status,'accepted');
  assert.equal(final.reviews.length,3);
  assert.deepEqual(e.review('v',l.id,accept),final);
  const {events,awards,tasks} = e.snapshot();
  assert.equal(tasks[0].status,'done');
  assert.equal(tasks[1].status,'open');
  assert.deepEqual(awards.map(a=>[a.project,a.userId,a.points]),[['a','author',8],['a','x',1],['a','v',1]]);
  assert.equal(events.filter(v=>v.type==='accept').length,1);
  assert.equal(e.next('y','a'),null);
});

test('revise reopens a task, with no report award or automatic follow-up', t => {
  const e = setup(t);
  const r = submit(e,'a',{outcome:'finding',followUp:'Another question?'});
  vote(e,r,'v',revise);
  assert.equal(vote(e,r,'w',revise).status,'revise');
  const {tasks,awards} = e.snapshot();
  assert.equal(tasks[0].status,'open');
  assert.equal(tasks.length,4);
  assert.deepEqual(awards.map(a=>a.points),[1,1]);
  const next = submit(e,'a',{outcome:'finding'});
  assert.notEqual(next.id,r.id);
  assert.equal(e.next('v','a').resultId,next.id);
});

test('follow-ups get a 10% draw, stay independent, survive restart and never chain', t => {
  let n = 0;
  let e = setup(t,catalog,{random:()=>n/100});
  const r = submit(e,'b',{followUp:'Another question?'});
  assert.equal(e.next('reviewer','b').resultId,r.id);
  e.review('reviewer',e.snapshot().leases[0].id,accept);
  vote(e,r,'w');
  e = new Engine(e.db,catalog,{verified:()=>true,random:()=>n/100});
  const lead = e.snapshot().tasks.find(t=>t.parentId===r.id);
  assert.equal(lead.project,'b');
  assert.equal(lead.points,3);
  assert.throws(()=>e.next('author','b',{taskId:lead.id}),{status:403});
  let chosen = 0;
  for (; n<100; n++) {
    const l = e.next('v','b');
    if (l.taskId===lead.id) chosen++;
    e.release('v',l.id);
  }
  assert.equal(chosen,10);
  n = 0;
  const newer = e.submit('x',e.next('x','b').id,{...report,followUp:'Yet another?'});
  assert.throws(()=>e.next('author','b',{resultId:newer.id}),{status:403});
  vote(e,newer,'v');
  vote(e,newer,'w');
  assert.equal(e.snapshot().tasks.filter(t=>t.parentId).length,1);
});

test('same-pin term changes fail atomically and later pins preserve historical records', t => {
  const e = setup(t,[first]);
  const r = submit(e,'a',{followUp:' WHAT is    known?'});
  vote(e,r,'v');
  vote(e,r,'w');
  const before = e.snapshot();
  assert.equal(before.tasks.length,1);
  assert.throws(()=>new Engine(e.db,[{...first,tasks:[{...task,title:'Changed'}]}]),{status:409});
  assert.throws(()=>new Engine(e.db,[{...first,repository:'ethereum/b'}]),{status:409});
  assert.deepEqual(e.snapshot(),before);
  const updated = new Engine(e.db,[{...first,revision:'b'.repeat(40)}]);
  assert.equal(updated.snapshot().tasks[0].status,'open');
  assert.deepEqual(updated.snapshot().awards,before.awards);
  assert.equal(updated.snapshot().results[0].revision,first.revision);
  assert.equal(e.next('author','a').revision,'b'.repeat(40));
});

test('failed settlement rolls back the vote, award, decision, events and lease state', t => {
  const e = setup(t);
  const r = submit(e);
  vote(e,r,'v');
  const l = e.next('w','a');
  const before = e.snapshot();
  e.db.exec(`CREATE TEMP TRIGGER fail_settlement BEFORE INSERT ON ar_awards WHEN NEW.userId='author'
             BEGIN SELECT RAISE(ABORT,'storage error'); END`);
  assert.throws(()=>e.review('w',l.id,accept),/storage error/);
  assert.deepEqual(e.snapshot(),before);
  e.db.exec('DROP TRIGGER fail_settlement');
  assert.equal(e.review('w',l.id,accept).status,'accepted');
  assert.equal(e.snapshot().awards.length,3);
  e.db.exec('BEGIN');
  assert.ok(e.next('author','b'));
  e.db.exec('ROLLBACK');
  assert.equal(e.snapshot().leases.length,3);
});

test('separate connections racing for a task never exceed its available slots', async t => {
  const dir = mkdtempSync(join(tmpdir(),'ar-engine-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,'race.db');
  const db = new DatabaseSync(path);
  t.after(()=>db.close());
  const e = new Engine(db,[first]);
  const script = `
    import { workerData, parentPort } from 'node:worker_threads';
    import { DatabaseSync } from 'node:sqlite';
    import { Engine } from '${new URL('./engine.mjs',import.meta.url)}';
    const { path, first, user } = workerData;
    const db = new DatabaseSync(path);
    const engine = new Engine(db,[first]);
    parentPort.postMessage(engine.next(user,'all'));
    db.close();
  `;
  const claim = user => new Promise((resolve,reject)=>{
    const worker = new Worker(new URL('data:text/javascript,'+encodeURIComponent(script)),{
      workerData:{path,first,user}
    });
    let result;
    worker.once('message',message=>{ result=message; });
    worker.once('error',reject);
    worker.once('exit',code=>code ? reject(new Error('Worker failed')) : resolve(result));
  });
  const won = (await Promise.all(['u','v','w','x','y'].map(claim))).filter(Boolean);
  assert.equal(won.length,3);
  assert.deepEqual(new Set(e.snapshot().leases),new Set(won));
  assert.equal(e.snapshot().events.length,3);
  assert.equal(new Set(won.map(l=>l.method)).size,3);
  assert.equal(won.filter(l=>l.lead).length,1);
});

test('rotating a pin retires old assignments without relabeling historical work',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const engine=new Engine(db,[first]);
  const earlier=engine.next('volunteer','a');
  const current=new Engine(db,[{...first,revision:'b'.repeat(40)}]);
  assert.equal(current.snapshot().leases[0].status,'released');
  assert.equal(current.snapshot().events[0].revision,earlier.revision);
  assert.throws(()=>current.progress('volunteer',earlier.id,'test'),{status:409});
  assert.equal(current.next('volunteer','a').revision,'b'.repeat(40));
});

test('guest recommendations cannot decide a report or expose a pending verdict', t=>{
  const e=setup(t,catalog,{verified:user=>user.startsWith('signed-')});
  const result=submit(e,'a',{severity:'medium'});
  for(const name of ['guest','guest2','signed-1','signed-2']) {
    const l=e.next(name,'a');
    e.progress(name,l.id,'My provisional view is private.');
    const pending=e.review(name,l.id,{verdict:'accept',body:'My supporting argument.'});
    assert.equal(pending.status,'review');
    assert.deepEqual(pending.reviews,[]);
  }
  const state=e.snapshot();
  assert.equal(state.results[0].voteCount,2);
  assert.equal(state.results[0].required,3);
  assert.ok(!JSON.stringify(state).includes('provisional'));
  assert.ok(!JSON.stringify(state).includes('supporting argument'));
  assert.equal(state.events.filter(v=>v.type==='review').length,4);
  assert(state.events.filter(v=>v.type==='review').every(v=>v.text==='Submitted a review.'));
  const decided=vote(e,result,'signed-3');
  assert.equal(decided.status,'accepted');
  assert.equal(decided.reviews.length,5);
  assert(!e.snapshot().awards.some(a=>a.userId.startsWith('guest')));
});

test('high-impact decisions require a separate operator, with durable reversal and withholding',t=>{
  const e=setup(t);
  e.db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,github TEXT)");
  for(const user of ['author','p','q']) e.db.prepare('INSERT INTO users VALUES(?,?)').run(user,user);
  const r=submit(e,'a',{evidence:{paths:'fileA.md',steps:'Read Appendix A.'},followUps:['Additional topic?','Other subject?']});
  assert.equal(vote(e,r,'p',{...accept,severity:'high'}).escalated,true);
  assert.throws(()=>e.resolve(r.id,'accept','Checked','notinvolved'),{status:409});
  const pending=vote(e,r,'q');
  assert.equal(pending.awaitingAdjudication,true);
  assert.equal(pending.status,'review');
  assert.equal(e.next('new','a'),null);
  for(const actor of ['P','q','author','operator']) assert.throws(()=>e.resolve(r.id,'accept','Checked',actor),{status:403});
  assert.throws(()=>e.resolve(r.id,'revise','Checked','external'),{status:409});
  assert.equal(e.resolve(r.id,'accept','Checked independently.','external').status,'accepted');
  const before=e.snapshot();
  assert.equal(before.tasks.filter(t=>t.parentId===r.id).length,2);
  assert.equal(before.awards.reduce((n,a)=>n+a.points,0),10);
  const child=e.next('child','a');
  const admin=new Engine(e.db,[],{sync:false});
  assert.equal(admin.correct(r.id,'Insufficient coverage','operator').status,'revise');
  const after=new Engine(e.db,catalog).snapshot();
  assert.equal(after.awards.reduce((n,a)=>n+a.points,0),0);
  assert.equal(after.tasks[0].status,'open');
  assert.equal(after.tasks.length,4);
  assert.equal(after.leases.find(l=>l.id===child.id).status,'released');
  assert.throws(()=>admin.correct(r.id,'Again','operator'),{status:409});
  assert.equal(admin.redact(r.id,'Privacy request','operator').withheld,true);
  const text=JSON.stringify(e.snapshot());
  for(const value of ['fileA.md','Appendix A','Additional topic?','Other subject?','Checked separately.']) {
    assert(!text.includes(value));
  }
});

test('concurrent researchers can submit independently but cannot review each other on that task',t=>{
  const e=setup(t);
  const x=e.next('x','a'),y=e.next('y','a');
  const a=e.submit('x',x.id,report);
  assert.throws(()=>e.submit('y',y.id,report),{status:409});
  const b=e.submit('y',y.id,{...report,body:'Different evidence.'});
  assert.deepEqual(new Set(e.snapshot().tasks[0].reviewIds),new Set([a.id,b.id]));
  assert.throws(()=>e.next('x','a',{resultId:b.id}),{status:403});
  assert.throws(()=>e.next('y','a',{resultId:a.id}),{status:403});
  const l=e.next('z','a',{resultId:b.id});
  e.concern('z',{project:'a',resultId:b.id,type:'conflict',body:'I contributed to this research.'});
  assert.throws(()=>e.review('z',l.id,accept),{status:403});
  e.release('z',l.id);
  assert.throws(()=>e.next('z','a',{resultId:b.id}),{status:403});
  vote(e,a,'p');vote(e,a,'q');
  assert.equal(e.snapshot().tasks[0].status,'review');
  vote(e,b,'w');vote(e,b,'v');
  assert.equal(e.snapshot().tasks[0].status,'done');
});

test('automatic work respects preferences, upstream readiness, and high-priority review across projects',t=>{
  const allowed=new Set(['b']);
  const e=setup(t,catalog,{ops:{ready:id=>allowed.has(id)},random:()=>0});
  assert.equal(e.next('reader','a'),null);
  e.preferences('reader',{kinds:['replication'],methods:['synthesis']});
  const first=e.next('reader','all');
  assert.equal(first.taskId,'extra');
  assert.equal(first.method,'synthesis');
  allowed.clear();
  assert.equal(e.next('reader','all').id,first.id);
  assert.equal(e.next('other','all'),null);
  const result=e.submit('reader',first.id,{...report,severity:'critical'});
  allowed.add('a');allowed.add('b');
  assert.equal(e.next('other','all').resultId,result.id);
});

test('independent question intake requires triage, rejects duplicates, and respects source changes',t=>{
  const e=setup(t);
  const base={project:'a',title:'Question',question:'Which assumptions change the expected output here?'};
  const proposed=e.ask('user',base);
  assert.equal(proposed.status,'pending');
  assert.throws(()=>e.ask('user',{...base,question:base.question.toUpperCase()}),{status:409});
  assert.throws(()=>e.ask('user',{...base,question:'what is known!'}),{status:409});
  const accepted=e.triage(proposed.id,'accept','operator');
  const target={taskId:accepted.taskId};
  assert.throws(()=>e.next('user','a',target),{status:403});
  const restarted=new Engine(e.db,catalog);
  assert.equal(restarted.next('other','a',target).taskId,accepted.taskId);
  assert.throws(()=>e.triage(proposed.id,'accept','operator'),{status:404});
  const old=e.ask('user',{...base,question:'Is the proof complete?'});
  const current=new Engine(e.db,[{...first,revision:'c'.repeat(40)}]);
  assert.throws(()=>current.triage(old.id,'accept','operator'),{status:409});
  assert.equal(current.triage(old.id,'decline','operator').status,'declined');
});

test('manifest work policy survives restarts and unlocks dependent assignments only after acceptance',t=>{
  const project={...first,tasks:[
    {...task,slots:1,methods:['replication'],priority:100},
    {...task,id:'child',dependsOn:['same'],priority:90},
    {...task,id:'other',slots:5},
  ]};
  const e=setup(t,[project]);
  const l=e.next('author','a');
  assert.equal(l.taskId,'same');
  assert.equal(l.method,'replication');
  assert.equal(e.next('x','a').taskId,'other');
  assert.equal(e.next('y','a',{taskId:'child'}),null);
  const r=e.submit('author',l.id,report);
  vote(e,r,'p');
  const restarted=new Engine(e.db,[project],{verified:()=>true});
  assert.deepEqual(restarted.snapshot().tasks[1].blockedBy,['same']);
  vote(restarted,r,'q');
  assert.equal(restarted.next('y','a').taskId,'child');
  assert.equal(restarted.snapshot().tasks[2].availableSlots,4);
});

test('generated assignments use project-specific points even from a sync-free admin process',t=>{
  const project={...first,points:{proof:8,replication:5,synthesis:9}};
  const e=setup(t,[project,second]);
  const r=submit(e,'a',{followUp:'Another question for A?'});
  vote(e,r,'p');
  vote(e,r,'q');
  const admin=new Engine(e.db,[],{sync:false});
  for(const id of ['a','b']) {
    const q=e.ask('u',{project:id,title:'Another subject',question:'What is left?'});
    admin.triage(q.id,'accept','moderator');
  }
  const questions=e.snapshot().tasks.filter(t=>t.questionId);
  assert.deepEqual(questions.map(t=>t.points),[9,9,3]);
});

test('preflight rejects a silent assignment even before the next snapshot',t=>{
  let time=Date.now();
  const e=setup(t,catalog,{now:()=>time});
  const l=e.next('u','a');
  time+=3600000;
  assert.throws(()=>e.preflight('u',l.id,report),{status:409});
});

test('research follows verified HEAD without changing the catalog, votes or credit for earlier work',t=>{
  let head='b'.repeat(40);
  const ops={ready:()=>!!head,head:()=>head};
  const e=setup(t,[first],{ops});
  const old=e.next('author','a');
  assert.equal(old.revision,first.revision);
  assert.equal(old.sourceRevision,head);
  head='c'.repeat(40);
  const newer=e.next('other','a');
  assert.equal(newer.sourceRevision,head);
  assert.equal(e.snapshot().tasks[0].sourceRevision,head);
  assert.equal(e.next('author','a').sourceRevision,old.sourceRevision);
  const beat=e.heartbeat('author',old.id);
  assert.equal(beat.latestRevision,head);
  assert.equal(beat.sourceRevision,old.sourceRevision);
  for(const fields of [{},{sourceRevision:head},{sourceRevision:null}]) {
    assert.throws(()=>e.preflight('author',old.id,{...report,...fields}),{status:409});
    assert.throws(()=>e.submit('author',old.id,{...report,...fields}),{status:409});
  }
  const earlier={...report,sourceRevision:old.sourceRevision};
  assert(e.preflight('author',old.id,earlier).ok);
  const result=e.submit('author',old.id,earlier);
  assert.equal(result.sourceRevision,old.sourceRevision);
  assert.deepEqual(e.submit('author',old.id,earlier),result);
  assert.throws(()=>e.submit('author',old.id,{...report,sourceRevision:head}),{status:409});
  assert.throws(()=>e.heartbeat('author',old.id,false,head),{status:409});
  const secondReport=e.submit('other',newer.id,{...report,body:'A newer observation.',sourceRevision:head});
  head='d'.repeat(40);
  const review=e.next('reviewer','a',{resultId:result.id});
  assert.equal(review.sourceRevision,old.sourceRevision);
  assert.equal(e.heartbeat('reviewer',review.id).latestRevision,head);
  assert.throws(()=>e.heartbeat('reviewer',review.id,false,head),{status:409});
  e.review('reviewer',review.id,accept);
  vote(e,result,'independent');
  vote(e,secondReport,'another');
  vote(e,secondReport,'last');
  const state=new Engine(e.db,[first],{ops}).snapshot();
  assert.deepEqual(state.results.map(r=>r.sourceRevision),[newer.sourceRevision,old.sourceRevision]);
  for(const who of ['author','other'])assert.equal(state.awards.find(a=>a.userId===who).points,task.points);
});

test('legacy assignments retain their catalog commit unless an active researcher opts in',t=>{
  const e=setup(t,[first]);
  const lease=e.next('author','a');
  const other=e.next('other','a');
  e.submit('other',other.id,report);
  e.db.exec('DROP TABLE ar_sources');
  let head=null,paused=false;
  const ops={ready:()=>!paused&&!!head,head:()=>head};
  const live=new Engine(e.db,[first],{ops});
  assert.equal(live.snapshot().results[0].sourceRevision,first.revision);
  assert.equal(live.next('author','a').sourceRevision,first.revision);
  assert.equal(live.heartbeat('author',lease.id).latestRevision,null);
  assert.equal(live.next('new','a'),null);
  head='b'.repeat(40);
  paused=true;
  assert.throws(()=>live.heartbeat('author',lease.id,false,head),{status:409});
  paused=false;
  assert.throws(()=>live.heartbeat('author',lease.id,true,head),{status:409});
  assert.throws(()=>live.heartbeat('author',lease.id,false,'c'.repeat(40)),{status:409});
  const switched=live.heartbeat('author',lease.id,false,head);
  assert.equal(switched.id,lease.id);
  assert.equal(switched.sourceRevision,head);
  assert.equal(switched.revision,first.revision);
  assert.equal(switched.expiresAt,lease.expiresAt);
  assert.equal(live.heartbeat('author',lease.id,false,head).sourceRevision,head);
  assert.equal(e.db.prepare("SELECT count(*) n FROM ar_audit WHERE action='source-change'").get().n,1);
  const sourceRevision=head;
  head=null;
  assert.equal(live.submit('author',lease.id,{...report,body:'Second report.',sourceRevision}).sourceRevision,sourceRevision);
  assert.equal(live.snapshot().results[1].sourceRevision,first.revision);
});

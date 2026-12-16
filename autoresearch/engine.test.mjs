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
  return new Engine(db, projects, options);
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
  assert.equal(e.next('v','a'),null);
  assert.equal(e.next('v','all').project,'b');
  assert.deepEqual(e.next('u','all'),a);
  assert.throws(()=>e.next('u','b'),{status:409});
  assert.throws(()=>e.next('w','all',{taskId:task.id}),{status:400});
  assert.throws(()=>e.next('w','missing'),{status:404});
  assert.equal(e.next('w','a',{taskId:'extra'}),null);
  assert.deepEqual(e.snapshot().tasks.map(t=>t.status),['leased','leased','open','paused']);
});

test('idempotency keys bind both selection and account, including an empty response', t => {
  const e = setup(t);
  const request = {taskId:task.id,requestId:'retry'};
  const lease = e.next('u','a',request);
  assert.deepEqual(e.next('u','a',request),lease);
  assert.equal(e.next('v','a',request),null);
  assert.throws(()=>e.next('u','b',request),{status:409});
  const released = e.release('u',lease.id);
  assert.equal(released.status,'released');
  assert.deepEqual(e.release('u',lease.id),released);
  assert.deepEqual(e.next('u','a',request),released);
  assert.equal(e.next('v','a',request),null);
  assert.deepEqual(e.snapshot().events.map(v=>v.type),['release','claim']);
  assert.ok(e.next('v','a'));
});

test('leases expire at the exact deadline and progress does not extend an assignment', t => {
  let now = 0;
  const e = setup(t,catalog,{now:()=>now});
  const proof = e.next('u','a');
  const short = e.next('v','b',{taskId:'extra'});
  const day = 86400000;
  assert.equal(Date.parse(proof.expiresAt),2*day);
  assert.equal(Date.parse(short.expiresAt),day);
  now = day-1;
  assert.deepEqual(e.progress('v',short.id,'Work in progress.'),short);
  now++;
  assert.throws(()=>e.submit('v',short.id,report),{status:409});
  assert.throws(()=>e.progress('v',short.id,'Still working'),{status:409});
  assert.equal(e.snapshot().leases[0].status,'expired');
  assert.ok(e.next('v','b',{taskId:'extra'}));
  const result = e.submit('u',proof.id,report);
  const review = e.next('reviewer','a');
  assert.equal(review.resultId,result.id);
  assert.equal(Date.parse(review.expiresAt),now+day);
  now+=day;
  assert.throws(()=>e.review('reviewer',review.id,accept),{status:409});
  assert.equal(e.next('other','a').resultId,result.id);
  assert.equal(e.snapshot().events.filter(v=>v.type==='expire').length,3);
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
  e = new Engine(e.db,catalog,{random:()=>n/100});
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

test('separate connections racing for a single task commit exactly one claim', async t => {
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
  const won = (await Promise.all(['u','v','w'].map(claim))).filter(Boolean);
  assert.equal(won.length,1);
  assert.deepEqual(e.snapshot().leases,won);
  assert.equal(e.snapshot().events.length,1);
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

import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Engine} from './engine.mjs';
import {decisions} from './decisions.mjs';
import {metrics} from './metrics.mjs';
import {collect,receiptFor} from './ops/reproduce.mjs';

const revision='a'.repeat(40);
const projects=['alpha','beta'].map(id=>({
  id,name:id,summary:'Example',repository:'ethereum/'+id,revision,status:'active',
  tasks:['first','second','combined'].map(id=>({id,title:id,question:'Which inputs?',kind:id==='combined'?'synthesis':'proof',
    points:id==='combined'?3:8,dependsOn:id==='combined'?['first','second']:[]})),
}));
const stamp=s=>new Date(s*1000).toISOString();
function setup(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  new Engine(db,projects);
  decisions(db);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const read=(project='all')=>metrics(db,new URLSearchParams({project}),()=>60000);
  const lease=(id,task='first',project='alpha',start=0,review=null)=>{
    run("INSERT INTO ar_leases VALUES(?,?,?,?,?,?,?,?,'submitted')",id,'person-'+id,project,revision,task,review,stamp(start),stamp(1000));
  };
  const submit=(id,task='first',project='alpha',start=0,status='accepted')=>{
    lease(id,task,project,start);
    run("INSERT INTO ar_results VALUES(?,?,?,?,?,?,?, ?,NULL,?,'finding',?)",id,id,project,revision,task,'person-'+id,
      'private title','private text',stamp(start),status);
  };
  return {db,run,read,lease,submit};
}

test('dependency coverage follows the assigned inputs across matching task IDs, redaction and pin changes',t=>{
  const {db,run,read,lease,submit}=setup(t);
  assert.equal(metrics(db).prerequisites.rate,null);
  assert.throws(()=>read('unknown'),{status:404});
  submit('a');
  submit('b','second');
  submit('c','second','beta');
  lease('full','combined');
  lease('partial','combined');
  for(const [id,ref] of [['full','a'],['full','b'],['partial','a'],['partial','c']])
    run('INSERT INTO ar_inputs VALUES(?,?)',id,ref);
  assert.deepEqual(read().prerequisites,{assignments:2,complete:1,rate:0.5});
  assert.equal(read('beta').prerequisites.assignments,0);
  run("INSERT INTO ar_metadata(resultId,severity,evidence,followUps,withheld) VALUES('b','low','{}','[]',1)");
  submit('replacement','second');
  assert.equal(read().prerequisites.complete,0);
  run("UPDATE ar_projects SET revision=? WHERE id='alpha'",'b'.repeat(40));
  assert.equal(read().prerequisites.assignments,0);
  run("UPDATE ar_projects SET status='removed' WHERE id='alpha'");
  assert.throws(()=>read('alpha'),{status:404});
});

test('coverage separates confirmations, potential overlap and reports awaiting recheck',t=>{
  const {run,read,submit}=setup(t);
  for(const id of ['one','two','three','four','five']){
    submit(id,'first',id==='four'?'beta':'alpha');
    run('INSERT INTO ar_parts(leaseId,partId,confirmation) VALUES(?,?,?)',id,'shared',+(id==='three'));
  }
  run("INSERT INTO ar_rechecks VALUES('five')");
  assert.deepEqual(read().coverage,{accepted:4,uniqueParts:2,partsPerReport:0.5,confirmations:1,possibleDuplicates:1});
  assert.equal(read('alpha').coverage.partsPerReport,0.3333);
  assert.equal(read('beta').coverage.possibleDuplicates,0);
});

test('retry cohort excludes overlapping work, removed handoffs and other projects',t=>{
  const {run,read,lease,submit}=setup(t);
  lease('source');
  run("INSERT INTO ar_messages VALUES('h','person-source','source','alpha',?,'first','handoff',NULL,'note','{}',?,NULL,NULL)",
    revision,stamp(3));
  submit('overlap');
  submit('later','first','alpha',4);
  submit('retry','first','alpha',5);
  submit('other','first','beta',6);
  run("INSERT INTO ar_retries VALUES('retry','h','private change')");
  assert.deepEqual(read().retries,{submissions:2,withChange:1,rate:0.5});
  assert.doesNotMatch(JSON.stringify(read()),/private|person-/);
  run("UPDATE ar_messages SET removedAt=? WHERE id='h'",stamp(10));
  assert.deepEqual(read().retries,{submissions:0,withChange:0,rate:null});
});

test('first verified reviews exclude advisory votes and never disclose pending verdicts',t=>{
  const {run,read,lease,submit}=setup(t);
  submit('settled','first','alpha',0,'revise');
  submit('pending','first','alpha',0,'review');
  submit('waiting','first','alpha',0,'review');
  for(const [id,result,at,verdict,verified] of [
    ['advisory','settled',1,'accept',0],['counted','settled',5,'revise',1],
    ['again','settled',7,'accept',1],['secret','pending',9,'revise',1]]){
    lease(id,'first','alpha',0,result);
    run('INSERT INTO ar_reviews VALUES(?,?,?,?,?,?)',result,id,'person-'+id,'private vote',stamp(at),verdict);
    run("INSERT INTO ar_ballots VALUES(?,?,'low')",id,verified);
  }
  const result=read();
  assert.deepEqual(result.reviews,{decided:1,firstRevise:1,firstReviseRate:1,reviewed:2,meanWaitSeconds:7,waiting:1});
  run("UPDATE ar_reviews SET verdict='accept' WHERE resultId='pending'");
  assert.deepEqual(read(),result);
  assert.doesNotMatch(JSON.stringify(result),/private|secret|person-/);
});

test('ruling wait and duplicate requests count each decision once',t=>{
  const {run,read}=setup(t);
  for(const id of ['open','closed']){
    run(`INSERT INTO ar_decisions(id,project,revision,question,questionKey,options,evidence,askedBy,askedAt,ruledAt)
      VALUES(?,'alpha',?,'private question',?,'[]','private','someone',?,?)`,id,revision,id,stamp(10),id==='closed'?stamp(42):null);
    run("INSERT INTO ar_decision_requests VALUES(?,'someone')",id);
  }
  run("INSERT INTO ar_decision_requests VALUES('closed','another')");
  assert.deepEqual(read().decisions,{pending:1,ruled:1,repeatRequests:1,meanWaitSeconds:32,oldestPendingSeconds:50});
  assert.equal(read('beta').decisions.meanWaitSeconds,null);
  assert.equal(read('beta').decisions.oldestPendingSeconds,null);
});

test('checker snapshots are bounded, pin-scoped, time-limited and contain no submitted text',async t=>{
  const {db,run}=setup(t);
  const directory=mkdtempSync(join(tmpdir(),'ae-metrics-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const read=(project='all',time=Date.now())=>metrics(db,new URLSearchParams({project}),()=>time,directory).checker;
  assert.equal(read(),null);
  const row={id:'sensitive',revision,project:'alpha',taskId:'first',evidence:{replay:'count 1 = 1'}};
  const items=[row,{...row,id:'other',project:'beta'},{...row,id:'hidden',withheld:true},row];
  const options={directory,mirrors:directory,projects,read:async()=>({items,total:items.length})};
  await collect(options);
  const old=receiptFor(directory,row);
  old.checker.build='b'.repeat(64);
  old.replay.status=old.replay.checks[0].status='mismatch';
  writeFileSync(join(directory,row.id+'.json'),JSON.stringify(old));
  await collect(options);
  const file=join(directory,'.comparisons.json');
  assert.equal(statSync(file).mode&0o777,0o600);
  assert.doesNotMatch(readFileSync(file,'utf8'),/sensitive|count 1|hidden/);
  assert.equal(read().sampled,2);
  assert.equal(read('alpha').changeRate,1);
  assert.equal(read('beta').changeRate,null);
  assert.equal(read('all',Date.now()+3601000),null);
  run("UPDATE ar_projects SET revision=? WHERE id='alpha'",'c'.repeat(40));
  assert.equal(read('alpha'),null);
  assert.equal(read().changed,0);
  const malformed=JSON.parse(readFileSync(file));
  malformed.rows.at(-1).changed='private';
  writeFileSync(file,JSON.stringify(malformed));
  assert.equal(read(),null);
});

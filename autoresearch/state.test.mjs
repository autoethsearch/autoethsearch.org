import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {publicState} from './state.mjs';
import {initAudit} from './audit.mjs';

test('state reuses only valid generations and rolls over at UTC midnight',t=>{
  const dir=mkdtempSync(join(tmpdir(),'ae-cache-'));
  const file=join(dir,'test.sqlite');
  const db=new DatabaseSync(file),other=new DatabaseSync(file);
  t.after(()=>{db.close();other.close();rmSync(dir,{recursive:true,force:true});});
  initAudit(db);
  db.exec('CREATE TABLE changes(value INTEGER); INSERT INTO changes VALUES(1)');
  let n=0,time=Date.UTC(2026,1,1,23,59,59);
  const read=publicState(db,()=>time,()=>{
    n++;
    const value=db.prepare('SELECT value FROM changes').get().value;
    return {value,projects:[],leases:[],awards:[],tasks:[],results:[]};
  });
  const a=read();
  assert.equal(read(),a);
  assert.equal(n,1);
  time+=1000;
  assert.equal(read().hash,a.hash);
  assert.equal(db.prepare('SELECT count(*) AS n FROM ar_exports').get().n,2);
  assert.equal(n,2);
  db.exec('UPDATE changes SET value=2');
  const b=read();
  assert.notEqual(a.hash,b.hash);
  assert.equal(b.data.value,2);
  other.exec('UPDATE changes SET value=3');
  assert.equal(read().data.value,3);
  assert.equal(n,4);
  time+=45_000;
  read();
  assert.equal(n,5);
});

test('daily exports keep separate commits for new work and earlier evidence',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  initAudit(db);
  const edition='a'.repeat(40),head='b'.repeat(40),examined='c'.repeat(40);
  const read=publicState(db,Date.now,()=>({
    projects:[],leases:[],awards:[],
    tasks:[{id:'task',project:'example',revision:edition,sourceRevision:head}],
    results:[{id:'report',project:'example',revision:edition,sourceRevision:examined,body:'omitted'}],
  }));
  read();
  const exported=JSON.parse(db.prepare('SELECT bytes FROM ar_exports').get().bytes);
  assert.equal(exported.tasks[0].sourceRevision,head);
  assert.equal(exported.results[0].sourceRevision,examined);
  assert.equal(exported.results[0].revision,edition);
  assert.equal(exported.results[0].body,undefined);
});

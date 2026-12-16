import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Engine} from './engine.mjs';
import {context} from './resources.mjs';
const a={id:'a',kind:'proof',title:'Example',question:'Which numbers?',points:8,slots:8};
const b={...a,id:'b',question:'How many?'};
const brief={scope:'Integers',exclusions:'Decimals',evidence:'Table',doneWhen:'Checked',
  parts:[{id:'one',focus:'First half',confirm:true},{id:'two',focus:'Second half'}]};
const project={id:'p',name:'P',status:'active',repository:'ethereum/p',revision:'a'.repeat(40),summary:'Synthetic',tasks:[{...a,brief},{...b,dependsOn:['a']}]};
function setup(t,p=project){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  return new Engine(db,[p],{verified:()=>true,random:()=>0});
}
const report=who=>({title:'Evidence',body:'Table '+who,outcome:'negative'});
function accept(engine,result) {
  for(const name of ['alice','bob']){
    const lease=engine.next(name,'p',{resultId:result.id});
    engine.review(name,lease.id,{verdict:'accept',body:'Checked.'});
  }
}
test('cover complementary parts once, request a distinct confirmation and gate dependent questions',t=>{
  const e=setup(t);
  const take=name=>e.next(name,'p',{taskId:'a'});
  const one=take('one'),two=take('two');
  assert.equal(one.partId,'one');
  assert.equal(two.partId,'two');
  assert.equal(context(e.snapshot(),two).focus,'Second half');
  assert.equal(e.preflight('one',one.id,report(1)).warnings.length,4);
  const first=e.submit('one',one.id,report(1));
  assert.equal(take('one'),null);
  const confirm=take('three');
  assert.equal(confirm.partId,'one');
  assert.equal(confirm.confirmation,true);
  assert.equal(take('four'),null);
  e.release('three',confirm.id);
  accept(e,first);
  assert.equal(take('alice'),null);
  assert.equal(e.snapshot().tasks[0].availableSlots,1);
  const next=take('four');
  accept(e,e.submit('two',two.id,report(2)));
  assert.equal(e.next('x','p',{taskId:'b'}),null);
  accept(e,e.submit('four',next.id,report(3)));
  const tasks=new Engine(e.db,[project]).snapshot().tasks;
  assert.equal(tasks[0].status,'done');
  assert.equal(tasks[1].status,'open');
  assert.throws(()=>new Engine(e.db,[{...project,tasks:[a]}]),/pinned brief/);
  e.correct(first.id,'Needs more evidence','operator');
  assert.equal(take('fresh').confirmation,false);
  assert.deepEqual(e.snapshot().tasks[1].blockedBy,['a']);
});
test('family only breaks comparable review ties, remains private and never blocks the sole candidate',t=>{
  const e=setup(t,{...project,tasks:[a,b]});
  assert.throws(()=>e.preferences('author',{modelFamily:'arbitrary'}),{status:400});
  const submit=(id,modelFamily)=>{
    e.preferences(id,{modelFamily});
    const lease=e.next(id,'p',{taskId:id});
    e.preferences(id,{modelFamily:''});
    return e.submit(id,lease.id,report(id));
  };
  const same=submit('a','gpt'),other=submit('b','claude');
  e.preferences('reviewer',{modelFamily:'gpt'});
  assert.equal(e.next('reviewer','p').resultId,other.id);
  e.preferences('another',{modelFamily:'gpt'});
  assert.equal(e.next('another','p').resultId,same.id);
  assert.doesNotMatch(JSON.stringify(e.snapshot()),/claude|gpt|modelFamily/);
});

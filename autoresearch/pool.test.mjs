import test from 'node:test';
import assert from 'node:assert/strict';
import { draw,key,score,prompt } from './pool.mjs';
const a = {id:'a',status:'active',revision:'a'.repeat(40),repository:'ethereum/a',
  tasks:[{id:'one',points:3},{id:'two',points:5}]};
const b = {...a,id:'b',tasks:[{id:'one',points:8}]};
const pool = [{...a,id:'paused',status:'paused'},a,b];

test('choose the project first even when one has twice as many tasks',()=>{
  const counts = {a:0,b:0};
  for(let i=0;i<100;i++) counts[draw(pool,'all',new Set(),null,()=>i/100).project.id]++;
  assert.deepEqual(counts,{a:50,b:50});
});
test('a project choice never spills, including when there is no work',()=>{
  const done = new Set([key(b,b.tasks[0])]);
  assert.equal(draw(pool,'b',done),null);
  assert.equal(draw(pool,'paused',done),null);
  assert.equal(draw(pool,'missing',done),null);
  assert.equal(draw(pool,'all',done).project.id,'a');
  assert.equal(draw(pool,'a',done,key(a,a.tasks[0])).task.id,'two');
});
test('unique, revision-bound scores stay with the selected project',()=>{
  const id = key(a,a.tasks[0]);
  const done = new Set([id,id]);
  assert.equal(score(a,done),3);
  assert.equal(score(b,done),0);
  assert.equal(score({...a,revision:'b'.repeat(40)},done),0);
  assert.equal(draw(pool,'a',done).task.id,'two');
  assert.match(prompt(a,a.tasks[0]),new RegExp(a.repository+'/tree/'+a.revision));
});

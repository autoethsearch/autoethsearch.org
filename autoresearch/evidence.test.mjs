import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Engine} from './engine.mjs';
import {context} from './resources.mjs';
import {rpc} from './mcp.mjs';

const parent={id:'a',kind:'proof',title:'Parent',question:'What is known?',points:8};
const child={...parent,id:'b',dependsOn:['a']};
const project={id:'one',name:'One',revision:'a'.repeat(40),repository:'ethereum/one',summary:'Example',status:'active',tasks:[parent,child]};
const lease={project:project.id,revision:project.revision,taskId:child.id};
const report={body:'Simple arithmetic.',title:'Evidence',outcome:'negative',evidence:{paths:'example.txt:1',limits:'Small cases.'}};

test('context and tools supply scoped prerequisite evidence, separate from same-question history',()=>{
  const result={...lease,...report,id:'ok',taskId:'a',status:'accepted',reviews:['private']};
  const data={tasks:[{...lease,...child}],events:[],results:[result,...[
    {project:'two'},{revision:'b'.repeat(40)},{withheld:true},{status:'review'},{needsRecheck:true},{correction:{}}
  ].map(fields=>({...result,...fields,id:'private'}))]};
  const packet=context(data,lease);
  const tool=rpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'research_context',arguments:{project:'one',taskId:'b'}}},{read:()=>data});
  assert.deepEqual(JSON.parse(tool.result.content[0].text).prerequisites,packet.prerequisites);
  assert.deepEqual(packet.history,[]);
  assert.equal(packet.prerequisites[0].reports[0].href,'/one/findings/ok/');
  assert.equal(packet.prerequisites[0].reports[0].limits,'Small cases.');
  assert.equal(packet.prerequisites[0].reports[0].sourceRevision,result.revision);
  assert.ok(!JSON.stringify(packet).includes('private'));
});

test('withdrawing a prerequisite flags dependent reports and active leases even after restart',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const engine=new Engine(db,[project],{verified:()=>true});
  const first=engine.next('u','one',{taskId:'a'});
  const r=engine.submit('u',first.id,report);
  for(const id of ['v','w'])engine.review(id,engine.next(id,'one',{resultId:r.id}).id,{verdict:'accept',body:'Checked.'});
  const l=engine.next('x','one',{taskId:'b'}),other=engine.next('y','one',{taskId:'b'});
  const dependent=engine.submit('x',l.id,report);
  new Engine(db,[project]).redact(r.id,'Withdrawn','operator');
  const data=engine.snapshot();
  assert.ok(data.results.find(row=>row.id===dependent.id).needsRecheck);
  assert.deepEqual(data.tasks[1].blockedBy,['a']);
  assert.throws(()=>engine.preflight('y',other.id,report),/Prerequisite/);
  assert.deepEqual(context(data,other).prerequisites[0].reports,[]);
});

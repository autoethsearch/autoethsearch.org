import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rpc} from './mcp.mjs';
import {context} from './resources.mjs';

test('stateless tools return public scoped context without votes, withheld records or credentials',()=>{
  const question={id:'a',title:'Question',project:'one',revision:'a1'};
  const ctx={origin:'https://autoethsearch.org',read:()=>({me:'private',projects:[],tasks:[question],results:[
    {...question,id:'b',taskId:'a',status:'review',body:'private'},
    {...question,id:'c',taskId:'a',status:'accepted',withheld:true},
    {...question,id:'d',taskId:'a',status:'accepted',reviews:['private']},
    {...question,id:'e',taskId:'a',status:'accepted',project:'two'}]})};
  const call=(name,args)=>rpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}},ctx);
  const value=call('research_context',{project:'one',taskId:'a'});
  assert.deepEqual(JSON.parse(value.result.content[0].text).history.map(r=>r.id),['d']);
  assert.ok(!JSON.stringify(value).includes('private'));
  assert.equal(call('check_draft',{draft:{}}).result.isError,true);
  assert.equal(call('research_search',{query:''}).result.isError,true);
  assert.equal(call('submit',{}).error.code,-32602);
  assert.equal(rpc({jsonrpc:'2.0',method:'notifications/initialized'},ctx),null);
  assert.equal(rpc({jsonrpc:'2.0',id:2,method:'tools/list'},ctx).result.tools.length,5);
});

test('discovery and assignment context distinguish current sources from earlier evidence',()=>{
  const project={id:'one',revision:'edition'};
  const task={project:'one',revision:'edition',sourceRevision:'current',title:'Split',id:'split',dependsOn:['counts']};
  const report={...task,id:'previous',taskId:'split',status:'accepted',sourceRevision:'earlier'};
  const data={projects:[project],tasks:[task],events:[],results:[report,{...report,id:'base',taskId:'counts',sourceRevision:'initial'}]};
  const read=(name,args)=>JSON.parse(rpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}},
    {read:()=>data}).result.content[0].text);
  const scope={project:'one',taskId:'split'};
  assert.equal(read('research_projects')[0].sourceRevision,'current');
  const search=read('research_search',{query:'split'});
  assert.equal(search.tasks[0].sourceRevision,'current');
  assert.equal(search.reports[0].sourceRevision,'earlier');
  const detail=read('research_context',scope);
  assert.equal(detail.revision,'edition');
  assert.equal(detail.sourceRevision,'current');
  for(const view of [detail,context(data,{...scope,revision:'edition'})]){
    assert.equal(view.history[0].sourceRevision,'earlier');
    assert.equal(view.prerequisites[0].reports[0].sourceRevision,'initial');
  }
  task.sourceRevision=null;
  assert.equal(read('research_projects')[0].sourceRevision,null);
  assert.equal(read('research_context',scope).sourceRevision,null);
});

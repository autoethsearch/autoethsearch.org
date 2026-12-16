import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rpc} from './mcp.mjs';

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

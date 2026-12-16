import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {application} from './serve.mjs';
import {loadCatalog} from './validate.mjs';
import {sha256} from './release.mjs';
import {createServer} from 'node:net';

test('public agent discovery, social previews, protocol integrity, feeds and MCP',async t=>{
  const db=new DatabaseSync(':memory:');
  const reserve=createServer().listen(0,'127.0.0.1');
  await once(reserve,'listening');
  const {port}=reserve.address();
  reserve.close();
  await once(reserve,'close');
  const origin='http://127.0.0.1:'+port;
  const server=application(db,{origin,examples:true}).listen(port,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close(); db.close();});
  const read=path=>fetch(origin+path);
  const post=(body,headers={})=>fetch(origin+'/api/v1/mcp',{method:'POST',
    headers:{'content-type':'application/json',...headers},body:JSON.stringify({jsonrpc:'2.0',...body})});
  const init={id:'1',method:'initialize'};
  assert.equal((await post(init,{origin:'https://example.org'})).status,403);
  assert.equal((await post(init,{cookie:'example=1'})).status,403);
  assert.equal((await (await post(init)).json()).result.serverInfo.name,'autoethsearch');
  assert.equal((await post({method:'notifications/initialized'})).status,202);
  const project=loadCatalog()[0];
  const call=(name,args)=>post({id:3,method:'tools/call',params:{name,arguments:args}}).then(r=>r.json()).then(r=>r.result);
  const context=await call('research_context',{project:project.id,taskId:project.tasks[0].id});
  assert.equal(JSON.parse(context.content[0].text).question,project.tasks[0].question);
  assert.equal((await call('check_draft',{draft:{}})).isError,true);
  const result=await read('/protocol.txt?project='+project.id);
  assert.equal(sha256(await result.text()),result.headers.get('x-protocol-sha256'));
  for(const scope of ['', '?project='+project.id, '?project='+project.id+'&taskId='+project.tasks[0].id]) {
    const current=await read('/protocol.txt'+scope);
    const join=await read('/join.txt'+scope);
    assert.equal(join.status,200);
    assert.equal(join.headers.get('x-protocol-sha256'),current.headers.get('x-protocol-sha256'));
    assert.equal(await join.text(),await current.text());
  }
  assert.equal((await read('/join.txt?project=unknown')).status,400);
  assert.equal((await fetch(origin+'/join.txt',{method:'POST'})).status,405);
  const feed=await (await read('/activity.xml?project=unknown')).text();
  assert.ok(!feed.includes('<entry>'));
  const news=await (await read('/news.xml')).text();
  assert.ok(!news.includes('· Progress ·'));
  for(const path of ['/','/assessment/','/progress/','/questions/','/queue/','/governance/','/data/','/learn/','/operations/']){
    const response=await read(path);
    assert.equal(response.status,200,path);
    assert.equal(response.headers.get('x-robots-tag'),null);
    assert.match(await response.text(),/property="og:image"/);
  }
  for(const path of ['/notices/','/account/','/connect/token/']){
    const response=await read(path);
    assert.match(response.headers.get('x-robots-tag'),/noindex/);
  }
});

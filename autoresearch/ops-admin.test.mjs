import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {api} from './api.mjs';
import {loadCatalog} from './validate.mjs';
import {administer} from './ops/admin.mjs';
import {operations} from './ops/control.mjs';

test('Host pause applies to a running API without resyncing the catalog and records no private case contents',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const projects=loadCatalog();
  const ops=operations(db,projects,{request:async url=>({status:200,text:async()=>projects.find(p=>url.includes('/'+p.repository+'/')).revision})});
  const route=api(db,projects,{ops,origin:'https://example.org'});
  await ops.refresh();
  const status=()=>route({method:'GET',headers:{}},{},new URL('https://example.org/api/v1/status'));
  assert((await status()).operations.ready);
  const pause=administer(db,['pause','all','Reviewing assignments']);
  assert.equal((await status()).operations.ready,false);
  assert.throws(()=>administer(db,['pause','all','Duplicate pause']));
  assert.throws(()=>administer(db,['resolve','unknown','accept','test']),/GitHub/);
  administer(db,['close',pause.id]);
  assert((await status()).operations.ready);
  assert.deepEqual(administer(db,['queue']),{questions:[],decisions:[]});
  assert.deepEqual(administer(db,['issues']),[]);
  assert.equal(administer(db,['verify']).ok,true);
  assert.equal(administer(db,['verify']).count,2);
  assert.equal(db.prepare("SELECT count(*) n FROM ar_projects WHERE status<>'removed'").get().n,projects.length);
});

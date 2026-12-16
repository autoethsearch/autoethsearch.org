import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verifyOwnerReview } from './approve-protocol.mjs';
import { releaseFiles, sha256 } from './release.mjs';
import { protocol } from './protocol.mjs';

test('release history matches exact protocol bytes and records immutable source hashes',()=>{
  const origin='https://autoethsearch.org';
  const files=releaseFiles(origin);
  const {records}=JSON.parse(files.get('/releases/index.json'));
  for(const record of records) {
    assert.equal(record.sha256,sha256(files.get(record.url)));
    assert.equal(record.source,sha256(readFileSync(new URL('./releases/v'+record.version+'.mjs',import.meta.url))));
  }
  assert.equal(files.get(records.at(-1).url),protocol(origin,{project:'all'}));
});
test('protocol authorization binds owner, merge, head and bytes',()=>{
  const target='1'.repeat(40),sha='2'.repeat(40);
  const pr={merged:true,merge_commit_sha:target,head:{sha},base:{ref:'main',repo:{full_name:'autoethsearch/autoethsearch.org'}}};
  const vote={state:'APPROVED',user:{login:'0xFredrik',id:84518844,type:'User'},commit_id:sha};
  const verify=(reviews,bytes='original')=>verifyOwnerReview(pr,reviews,target,bytes,'original');
  assert.equal(verify([vote]),sha256('original'));
  assert.throws(()=>verify([vote],'changed'));
  for(const patch of [{commit_id:target},{state:'DISMISSED'},{state:'CHANGES_REQUESTED'}])
    assert.throws(()=>verify([vote,{...vote,...patch}]));
  assert.throws(()=>verify([{...vote,user:{...vote.user,id:0}}]));
});

test('only an exact owner review can authorize an owner-authored release',()=>{
  const target='1'.repeat(40),sha='2'.repeat(40);
  const user={login:'0xFredrik',id:84518844,type:'User'};
  const pr={merged:true,merge_commit_sha:target,head:{sha},user,base:{ref:'main',repo:{full_name:'autoethsearch/autoethsearch.org'}}};
  const vote={user,state:'COMMENTED',body:'/approve-protocol '+sha,commit_id:sha};
  const verify=(reviews,change={})=>verifyOwnerReview({...pr,...change},reviews,target,'same','same');
  assert.equal(verify([vote]),sha256('same'));
  for(const patch of [{body:'yes'},{body:vote.body+' extra'},{body:'/approve-protocol '+target},
    {user:{...user,id:1}},{state:'PENDING'},{commit_id:target}])
    assert.throws(()=>verify([{...vote,...patch}]));
  assert.throws(()=>verify([vote],{user:{id:5}}));
  assert.throws(()=>verify([vote],{base:{...pr.base,ref:'other'}}));
  assert.throws(()=>verify([vote],{head:{sha:target}}));
  for(const state of ['DISMISSED','CHANGES_REQUESTED'])
    assert.throws(()=>verify([vote,{...vote,state}]));
});

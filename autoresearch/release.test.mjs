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
  const pr={merged:true,merge_commit_sha:target,head:{sha},base:{ref:'m/ethereum-autoresearch',repo:{full_name:'ethfleet/sphincs.review'}}};
  const vote={state:'APPROVED',user:{login:'0xFredrik',id:84518844,type:'User'},commit_id:sha};
  const verify=(reviews,bytes='original')=>verifyOwnerReview(pr,reviews,target,bytes,'original');
  assert.equal(verify([vote]),sha256('original'));
  assert.throws(()=>verify([vote],'changed'));
  for(const patch of [{commit_id:target},{state:'DISMISSED'},{state:'CHANGES_REQUESTED'}])
    assert.throws(()=>verify([vote,{...vote,...patch}]));
  assert.throws(()=>verify([{...vote,user:{...vote.user,id:0}}]));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verifyOwnerReview } from './approve-protocol.mjs';
import { releaseFiles, sha256 } from './release.mjs';
import { protocol } from './releases/v0.2.mjs';

test('scoped join instructions verify against the tracked default and exact guide bytes',()=>{
  const origin='https://autoethsearch.org';
  const files=releaseFiles(origin);
  const entry=JSON.parse(files.get('/releases/index.json')).records.find(r=>r.version==='0.2');
  const canonical=readFileSync(new URL('./releases/protocol-v0.2.txt',import.meta.url),'utf8');
  assert.equal(canonical,files.get(entry.url));
  assert.equal(sha256(files.get(entry.guide)),entry.guideSha256);
  assert.ok(canonical.includes(entry.guideSha256));
  for(const scope of [{project:'all'},{project:'lean-vm',taskId:'a'},{project:'lean-xmss',resultId:'b'}]){
    const scoped=protocol(origin,scope);
    assert.ok(scoped.includes(JSON.stringify(scope)));
    assert.equal(scoped.replace(/^Scope: .*$/m,'Scope: {"project":"all"}'),canonical);
  }
});

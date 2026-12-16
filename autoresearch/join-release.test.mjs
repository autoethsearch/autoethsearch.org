import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verifyOwnerReview } from './approve-protocol.mjs';
import { releaseFiles, sha256 } from './release.mjs';
import { protocol as previous } from './releases/v0.2.mjs';
import { protocol as current } from './releases/v0.3.mjs';

for(const [version,protocol] of [['0.2',previous],['0.3',current]]) test('verify the canonical Join v'+version+' and guide bytes',()=>{
  const origin='https://autoethsearch.org';
  const files=releaseFiles(origin);
  const entry=JSON.parse(files.get('/releases/index.json')).records.find(r=>r.version===version);
  const canonical=readFileSync(new URL('./releases/protocol-v'+version+'.txt',import.meta.url),'utf8');
  assert.equal(canonical,files.get(entry.url));
  assert.equal(sha256(files.get(entry.guide)),entry.guideSha256);
  assert.ok(canonical.includes(entry.guideSha256));
  for(const scope of [{project:'all'},{project:'lean-vm',taskId:'a'},{project:'lean-xmss',resultId:'b'}]){
    const scoped=protocol(origin,scope);
    assert.ok(scoped.includes(JSON.stringify(scope)));
    assert.equal(scoped.replace(/^Scope: .*$/m,'Scope: {"project":"all"}'),canonical);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { releaseFiles, sha256 } from './release.mjs';
import { protocol as v02 } from './releases/v0.2.mjs';
import { protocol as v03 } from './releases/v0.3.mjs';
import { protocol as v04 } from './releases/v0.4.mjs';

const origin='https://autoethsearch.org';
const files=releaseFiles(origin);
const {current,records}=JSON.parse(files.get('/releases/index.json'));

for(const [version,protocol,guide] of [['0.2',v02,'0.2'],['0.3',v03,'0.2'],['0.4',v04,'0.4']]) {
  test('verify the canonical Join v'+version+' and guide bytes',()=>{
    const entry=records.find(r=>r.version===version);
    const canonical=readFileSync(new URL('./releases/protocol-v'+version+'.txt',import.meta.url),'utf8');
    assert.equal(canonical,files.get(entry.url));
    assert.equal(entry.guide,'/releases/agent-v'+guide+'.txt');
    assert.equal(sha256(files.get(entry.guide)),entry.guideSha256);
    assert.ok(canonical.includes(origin+entry.guide));
    assert.ok(canonical.includes(entry.guideSha256));
    for(const path of [entry.url,entry.guide]) {
      assert.equal(files.get(path+'.sha256'),sha256(files.get(path))+'  '+path.split('/').pop()+'\n');
    }
    for(const scope of [{project:'all'},{project:'lean-vm',taskId:'a'},{project:'lean-xmss',resultId:'b'}]){
      const scoped=protocol(origin,scope);
      assert.ok(scoped.includes(JSON.stringify(scope)));
      assert.equal(scoped.replace(/^Scope: .*$/m,'Scope: {"project":"all"}'),canonical);
    }
  });
}

test('the active join points to the main branch and binds a separate agent guide',()=>{
  const latest=records.at(-1);
  assert.equal(current,'0.4');
  assert.equal(latest.version,current);
  const raw='https://raw.githubusercontent.com/autoethsearch/autoethsearch.org/refs/heads/main/autoresearch';
  assert.ok(files.get(latest.url).split('\n').includes(raw+latest.url));
  assert.deepEqual(readFileSync(new URL('./protocol.mjs',import.meta.url)),
    readFileSync(new URL('./releases/v0.4.mjs',import.meta.url)));
  assert.notEqual(latest.guideSha256,records.at(-2).guideSha256);
});

test('published v0.2 and v0.3 joins and their shared guide remain byte-identical',()=>{
  const existing={
    'agent-v0.2.txt':'5283d7a0c68c1e707e519a5e814fa977192f844edc298cf54dd29642b7289471',
    'protocol-v0.2.txt':'894f67a39b4269a3a33039d79d54c4659a2e4f007902592bcf2110162aa579a7',
    'protocol-v0.3.txt':'82a231ef449194c78f4ba4656b1fd6d188282d47ff4d2845866a693632e0097e'
  };
  for(const [name,digest] of Object.entries(existing)) assert.equal(sha256(files.get('/releases/'+name)),digest);
});

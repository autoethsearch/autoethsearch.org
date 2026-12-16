import test from 'node:test';
import assert from 'node:assert/strict';
import {replay} from './replay.mjs';
import {statements,crossCheck} from './ops/cross-check.mjs';
import {reproduce} from './ops/reproduce.mjs';

const home=process.env.REPLAY_LEAN_HOME;
const input=['bits !(a & b) = (!a | !b)','bits (a ^ b) = 0','count (2 - 3) = 0',
  'count (00001 + 2) = 3','sha256 - = '+ '00'.repeat(32),
  'sha3-256 - = a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a',
  'shake128 - = 7f9c2ba4','shake256 - = 46b9dd2b0ba88d13233b3feb743eeb24'].join('\n');
const checks=replay(input);

test('translate only validated fixtures into closed propositions and fixed vectors',()=>{
  const {lean,vectors}=statements(input,checks);
  assert.equal(lean.length,4);
  assert.match(lean[0],/∀ \(a b : Bool\)/);
  assert.match(lean[1],/¬ .*Bool.xor/);
  assert.match(lean[2],/¬ .*2 : Int/);
  assert.doesNotMatch(lean[3],/00001/);
  assert.equal(vectors.length,4);
  assert.throws(()=>statements('bits a = b\n#eval IO.println 1',checks));
  assert.throws(()=>statements(input,checks.slice(1)));
  assert.equal(crossCheck(input,checks,'relative'),'unverified');
});

test('isolated Lean and hash checks confirm both matches and mismatches',{skip:!home},()=>{
  const report={id:'test',project:'sample',taskId:'count',revision:'a'.repeat(40),evidence:{replay:input}};
  const result=reproduce(report,[],undefined,home);
  assert.equal(result.replay.status,'mismatch');
  assert.equal(result.replay.crossCheck,'confirmed');
  for(const i of [1,6]){
    const changed=checks.map((c,j)=>i===j?{...c,status:c.status==='matched'?'mismatch':'matched'}:c);
    assert.equal(crossCheck(input,changed,home),'unverified');
  }
});

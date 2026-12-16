import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {replay} from './replay.mjs';
import {assess} from './research.mjs';
import {reproduce,receiptFor,collect} from './ops/reproduce.mjs';

const project={id:'one',revision:'a'.repeat(40)};
const report={project:project.id,revision:project.revision,id:'report1',taskId:'count',
  title:'Test',body:'Public synthetic fixture',outcome:'negative'};
const sample=input=>({...report,evidence:{replay:input}});
const vectors=[
  'sha256 616263 = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  'sha3-256 - = a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a',
  'shake128 - = 7f9c2ba4e88f827d616045507605853e',
  'shake256 - = 46b9dd2b0ba88d13233b3feb743eeb24'
];

test('offline replay checks exact arithmetic, complete truth tables and fixed hash vectors',()=>{
  const statements=[
    'bits !(a & b) = (!a | !b)',
    'bits (((a ^ b) | (c ^ d)) & ((e ^ f) | (g ^ h))) = 0',
    'count ((9007199254740992 + 1) - 9007199254740992) = 1',
    'count ((2 * 4) + 1) = 10',...vectors
  ].join('\r\n');
  const draft=assess(sample(statements));
  const results=replay(draft.evidence.replay);
  assert.deepEqual(results[0],{type:'bits',cases:4,differences:0,status:'matched'});
  assert.deepEqual(results[1],{type:'bits',cases:256,differences:144,status:'mismatch'});
  assert.deepEqual(results.slice(2).map(c=>c.status),['matched','mismatch',...vectors.map(()=>'matched')]);
  assert.equal(replay(vectors[0].replace('616263','-'))[0].status,'mismatch');
  assert.equal(replay('bits !1 = 0')[0].cases,1);
});

test('intake rejects malformed, executable or oversized inputs before replay',()=>{
  for(const input of ['bits a = b = c','bits a ^ b = a','bits a = (a & a) + 0',
    'bits i = i','bits '+ '!'.repeat(33)+'a = a','bits a = require("fs")',
    'count 12 = 1 2','count 1 = a','count '+'1'.repeat(33)+' = 0',
    'count (1 / 0) = 0','bits a = a\n'.repeat(9),'bits 0 = 0\n\nbits 1 = 1',
    'sha256 123 = 00','shake256 00 = abc','shake256 - = '+'ab'.repeat(513),
    'sha1 00 = aa','file:///tmp/test','https://example.org','active content']){
    assert.throws(()=>assess(sample(input)),{status:400},input);
  }
  assert.equal(reproduce(sample('invalid'),[project]).replay.status,'unavailable');
});

test('replay receipts bind the exact fixtures and remain independent of citation checks',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'ae-replay-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const row=sample(['bits 0 = 1',...vectors].join('\n'));
  const opts={directory,mirrors:directory,projects:[project],read:async()=>({items:[row],total:1})};
  await collect(opts);
  const receipt=receiptFor(directory,row);
  assert.equal(receipt.status,'uncited');
  assert.equal(receipt.replay.status,'mismatch');
  assert.deepEqual(receipt.replay.checks,replay(row.evidence.replay));
  assert.equal(receiptFor(directory,sample('bits 1 = 1')),null);
  assert.equal(receiptFor(directory,{...row,withheld:true}),null);
  const publish=()=>writeFileSync(join(directory,report.id+'.json'),JSON.stringify(receipt));
  receipt.replay.checks[0].extra='private';
  publish();
  assert.ok(!JSON.stringify(receiptFor(directory,row)).includes('private'));
  receipt.replay.checks[0].differences=999;
  publish();
  assert.equal(receiptFor(directory,row),null);
  receipt.replay={status:'unavailable',checks:[]};
  publish();
  await collect(opts);
  assert.equal(receiptFor(directory,row).replay.status,'mismatch');
});

test('preflight locates malformed replay checks and gives a valid example for the right syntax',()=>{
  const valid='count ((1 + 2) + 3) = 6';
  assert.throws(()=>assess(sample('bits a = a\ncount (1 + 2 + 3) = 6')),
    e=>e.status===400&&e.message.includes('line 2')&&e.message.includes(valid));
  assert.equal(assess(sample(valid)).evidence.replay,valid);
  assert.throws(()=>assess(sample('bits unseen = a')),e=>e.message.includes('bits (a ^ b)')&&!e.message.includes('unseen'));
  assert.throws(()=>assess(sample('sha256 - = ab')),/64 hex digits/);
  assert.throws(()=>assess(sample('bits 1 = 1\n'.repeat(9))),/eight replay lines/);
});

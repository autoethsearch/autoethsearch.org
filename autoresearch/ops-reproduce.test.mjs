import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {reproduce,collect,receiptFor} from './ops/reproduce.mjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
function setup(t) {
  const mirrors=mkdtempSync(join(tmpdir(),'ae-citations-'));
  t.after(()=>rmSync(mirrors,{recursive:true,force:true}));
  // A raw tree fixture exercises git object reads with no commits or checkout.
  const path=join(mirrors,'ethereum','catalog.git');
  const git=(input,...args)=>execFileSync('git',args,{input,encoding:'utf8',
    env:{PATH:'/usr/bin:/bin',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}).trim();
  git('','init','--bare','--quiet',path);
  const object=(input,...args)=>git(input,'--git-dir='+path,...args);
  const body='throw Error("Never execute evidence");\r\n// second line\n// final line';
  const file=object(body,'hash-object','-w','--stdin');
  const revision=object('100755 blob '+file+'\tdata.js\n120000 blob '+file+'\tlink.js\n','mktree');
  const project={id:'one',revision,repository:'ethereum/catalog'};
  const report={id:'r-1',revision,project:project.id,taskId:'question',evidence:{paths:'data.js'}};
  return {mirrors,body,report,project};
}

test('Citations are checked against exact pinned bytes and plain path ranges in a separate worker',t=>{
  const {mirrors,body,report,project}=setup(t);
  const verify=paths=>reproduce({...report,evidence:{paths}},[project],mirrors);
  assert.equal(verify('data.js').checks[0].sha256,hash(body));
  const checked=verify('data.js:L2-L3 sha256='+hash('// second line\n// final line')+'\ndata.js:1');
  assert.equal(checked.status,'matched');
  assert.equal(checked.checks[1].sha256,hash('throw Error("Never execute evidence");\r\n'));
  assert.equal(verify('data.js:1 sha256='+hash('other')).status,'mismatch');
  assert.equal(verify('ethereum/catalog::data.js:3').status,'matched');
  for(const path of ['outside/repo::data.js','../data.js','/data.js','data.js:4','data.js:2-5','data.js:3-1',
    'link.js','https://example.org','unknown','./data.js','data.js:*'])assert.equal(verify(path).status,'mismatch',path);
  assert.equal(verify('').status,'uncited');
  assert.equal(verify('data.js\n'.repeat(11)).status,'unavailable');
  assert.equal(reproduce(report,[],mirrors).status,'unavailable');
  assert.equal(reproduce(report,[project],join(mirrors,'missing')).status,'unavailable');
});

test('Published receipts exclude report text and disappear on withdrawal, mismatch or replacement',async t=>{
  const {mirrors,report,project}=setup(t);
  const directory=join(mirrors,'out');
  const options={directory,mirrors,projects:[project],read:async()=>({items:[report],total:1})};
  assert.equal((await collect(options)).matched,1);
  assert.equal((await collect(options)).matched,0);
  const receipt=receiptFor(directory,report);
  assert.equal(receipt.status,'matched');
  assert.equal(JSON.stringify(receipt).includes('data.js'),false);
  assert.equal(receiptFor(directory,{...report,withheld:true}),null);
  assert.equal(receiptFor(directory,{...report,id:'../foo'}),null);
  assert.equal(receiptFor(directory,{...report,evidence:{paths:'link.js'}}),null);
  const path=join(directory,report.id+'.json');
  writeFileSync(path,JSON.stringify({...receipt,checks:[]}));
  assert.equal(receiptFor(directory,report),null);
  rmSync(path);
  symlinkSync(join(directory,'absent'),path);
  assert.equal(receiptFor(directory,report),null);
});

test('Mirror provisioning uses allowlisted pinned commits only and rejects aliases and unexpected commits',async t=>{
  const {populate}=await import('./ops/mirror.mjs');
  const {mirrors,project}=setup(t);
  const folder=join(mirrors,'new');
  const commands=[];
  const run=args=>{commands.push(args);return project.revision;};
  assert.deepEqual(populate(folder,[project,project],run),[project.repository+'@'+project.revision]);
  const fetch=commands.find(c=>c.includes('fetch'));
  assert(fetch.includes('--no-recurse-submodules'));
  assert(fetch.includes('http.followRedirects=false'));
  assert.deepEqual(fetch.slice(-2),['https://github.com/ethereum/catalog.git',project.revision+':refs/autoethsearch/'+project.revision]);
  assert.throws(()=>populate(folder,[project],()=>''),/verification/);
  assert.throws(()=>populate(folder,[{...project,revision:'HEAD'}],run),/pin/);
  assert.throws(()=>populate(folder,[{...project,repository:'other/catalog'}],run),/pin/);
  assert.throws(()=>populate(folder,[{...project,repository:'ethereum/../catalog'}],run),/pin/);
  symlinkSync(folder,join(mirrors,'alias'));
  assert.throws(()=>populate(join(mirrors,'alias'),[project],run),/private/);
});

test('Pending evidence is processed before unavailable mirrors are retried',async t=>{
  const {mirrors,report,project}=setup(t);
  const directory=join(mirrors,'out');
  const items=Array.from({length:25},(_,i)=>({...report,id:'a'+i}));
  const options={directory,mirrors:join(mirrors,'missing'),projects:[project],read:async()=>({items,total:items.length})};
  assert.equal((await collect(options)).unavailable,25);
  items.push({...report,evidence:{}});
  assert.equal((await collect(options)).uncited,1);
  assert.equal(receiptFor(directory,{...report,id:undefined}),null);
});

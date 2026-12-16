import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {cpSync,mkdirSync,mkdtempSync,rmSync,writeFileSync,symlinkSync,readFileSync,statSync} from 'node:fs';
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
  return {mirrors,body,report,project,object};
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

test('Mirror provisioning verifies catalog pins, deduplicates matching HEAD and rejects aliases',async t=>{
  const {populate}=await import('./ops/mirror.mjs');
  const {mirrors,project}=setup(t);
  const folder=join(mirrors,'new');
  const commands=[];
  const run=args=>{
    commands.push(args);
    return args.includes('ls-remote')?project.revision+'\tHEAD\n':project.revision;
  };
  assert.deepEqual(populate(folder,[project,project],run),[project.repository+'@'+project.revision]);
  assert.equal(commands.filter(c=>c.includes('ls-remote')).length,1);
  assert.equal(commands.filter(c=>c.includes('fetch')).length,1);
  const fetch=commands.find(c=>c.includes('fetch'));
  assert(fetch.includes('--no-recurse-submodules'));
  assert(fetch.includes('http.followRedirects=false'));
  assert.deepEqual(fetch.slice(-2),['https://github.com/ethereum/catalog.git',project.revision+':refs/autoethsearch/'+project.revision]);
  assert.throws(()=>populate(folder,[project],args=>args.includes('rev-parse')?'b'.repeat(40):run(args)),/verification/);
  for(const advertised of ['',project.revision,'0'.repeat(40)+'\tHEAD',project.revision+'\trefs/heads/main',
    project.revision+'\tHEAD\n'+'b'.repeat(40)+'\tHEAD']){
    assert.throws(()=>populate(folder,[project],args=>args.includes('ls-remote')?advertised:run(args)),/HEAD verification/);
  }
  assert.throws(()=>populate(folder,[{...project,revision:'HEAD'}],run),/pin/);
  assert.throws(()=>populate(folder,[{...project,repository:'other/catalog'}],run),/pin/);
  assert.throws(()=>populate(folder,[{...project,repository:'ethereum/../catalog'}],run),/pin/);
  symlinkSync(folder,join(mirrors,'alias'));
  assert.throws(()=>populate(join(mirrors,'alias'),[project],run),/private/);
});

test('mirrors fetch advertised primary commits and retain earlier pins without following secondary branches',async t=>{
  const {populate}=await import('./ops/mirror.mjs');
  const {mirrors,project}=setup(t);
  const directory=join(mirrors,'new');
  const source={repository:'ethereum/secondary',revision:'a'.repeat(40)};
  const projects=[{...project,sources:[source],sourceRevision:'c'.repeat(40)}];
  const heads=[],fetches=[];
  let head='b'.repeat(40);
  function run(args){
    if(args.includes('ls-remote')){
      heads.push(args.slice(-2));
      return head+'\tHEAD\n';
    }
    if(args.includes('fetch')){
      const [url,refspec]=args.slice(-2);
      const [revision,ref]=refspec.split(':');
      assert.equal(ref,'refs/autoethsearch/'+revision);
      fetches.push([url,revision]);
      // Model the retained immutable reference without making a network request.
      const base=args[0].slice('--git-dir='.length);
      mkdirSync(join(base,'refs/autoethsearch'),{recursive:true});
      writeFileSync(join(base,ref),revision);
    }
    if(args.includes('rev-parse'))return args.at(-1).split('/').at(-1).split('^')[0];
    return '';
  }
  populate(directory,projects,run);
  head='d'.repeat(40);
  populate(directory,projects,run);
  const url='https://github.com/'+project.repository+'.git';
  assert.deepEqual(heads,[[url,'HEAD'],[url,'HEAD']]);
  assert.deepEqual(fetches,[[url,project.revision],[url,'b'.repeat(40)],
    ['https://github.com/ethereum/secondary.git',source.revision],[url,head]]);
  assert.equal(readFileSync(join(directory,project.repository+'.git/refs/autoethsearch','b'.repeat(40)),'utf8'),'b'.repeat(40));
});

test('primary citations use the frozen source commit and secondary citations retain their catalog pins',async t=>{
  const {mirrors,body,project,report,object}=setup(t);
  const nextBody='a later source revision';
  const file=object(nextBody,'hash-object','-w','--stdin');
  const tree=object('100644 blob '+file+'\tdata.js\n','mktree');
  const who='Example <test@example.invalid> 1700000000 +0000';
  const sourceRevision=object('tree '+tree+'\nauthor '+who+'\ncommitter '+who+'\n\nExample\n','hash-object','-t','commit','-w','--stdin');
  const reference={repository:'ethereum/reference',revision:project.revision};
  cpSync(join(mirrors,project.repository+'.git'),join(mirrors,reference.repository+'.git'),{recursive:true});
  const projects=[{...project,sources:[reference]}];
  const directory=join(mirrors,'out');
  const current={...report,sourceRevision,evidence:{paths:'data.js\nethereum/catalog::data.js\nethereum/reference::data.js'}};
  const options={directory,mirrors,projects,read:async()=>({items:[current],total:1})};
  assert.equal((await collect(options)).matched,1);
  const receipt=receiptFor(directory,current);
  assert.equal(receipt.revision,project.revision);
  assert.equal(receipt.sourceRevision,sourceRevision);
  assert.deepEqual(receipt.checks.map(c=>c.sha256),[hash(nextBody),hash(nextBody),hash(body)]);
  assert.equal(receiptFor(directory,{...current,sourceRevision:project.revision}),null);
  assert.equal(receiptFor(directory,{...current,sourceRevision:undefined}),null);
  assert.equal((await collect(options)).matched,0);
  assert.equal(reproduce({...report,sourceRevision:'f'.repeat(40)},projects,mirrors).status,'unavailable');
  for(const bad of ['HEAD','0'.repeat(40),'--help',null,[sourceRevision]]){
    assert.throws(()=>reproduce({...report,sourceRevision:bad},projects,mirrors),/public report/);
  }
  // Old receipts without a sourceRevision field keep their exact identity.
  const legacy=reproduce(report,projects,mirrors);
  assert.equal(legacy.reportDigest,hash(JSON.stringify([report.id,project.id,report.taskId,project.revision,'data.js'])));
  delete legacy.sourceRevision;
  writeFileSync(join(directory,report.id+'.json'),JSON.stringify(legacy));
  assert.deepEqual(receiptFor(directory,{...report,sourceRevision:project.revision}),receiptFor(directory,report));
  assert.equal(receiptFor(directory,report).checks[0].sha256,hash(body));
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

test('checker and tool upgrades replay unchanged evidence with private, bounded history',async t=>{
  const {mirrors,report,project}=setup(t);
  const directory=join(mirrors,'out');
  const options={directory,mirrors,projects:[project],read:async()=>({items:[report],total:1})};
  const path=join(directory,report.id+'.json');
  const history=join(directory,report.id+'.history');
  const receipt=()=>receiptFor(directory,report);
  const save=record=>writeFileSync(path,JSON.stringify(record));
  await collect(options);
  const current=receipt();
  assert.match(current.checker.build,/^[a-f0-9]{64}$/);
  assert.equal(current.checker.tools.node,process.versions.node);
  assert.equal(current.checker.tools.openssl,process.versions.openssl);
  assert.match(current.checker.tools.git,/^\d+\.\d+\.\d+$/);
  assert.equal(current.checker.tools.lean,undefined);
  assert.equal(current.comparison,undefined);

  const {checker,...legacy}=current;
  save({...legacy,extra:'sensitive'});
  assert.deepEqual(receipt(),legacy);
  assert.equal((await collect(options)).matched,1);
  assert.deepEqual(receipt().comparison,{previousBuild:'legacy',outcome:'unchanged'});
  assert.equal((await collect(options)).matched,0);
  assert.equal(statSync(history).mode&0o777,0o600);
  assert.deepEqual(JSON.parse(readFileSync(history)),[legacy]);

  const old=receipt();
  old.checker.build='a'.repeat(64);
  old.checks[0].sha256=hash('different bytes');
  save(old);
  assert.equal((await collect(options)).matched,1);
  assert.deepEqual(receipt().comparison,{previousBuild:old.checker.build,outcome:'changed'});
  assert.equal(receipt().checker.build,checker.build);

  const other=receipt();
  other.checker.tools.node='1.0.0';
  save(other);
  assert.equal((await collect({...options,mirrors:join(mirrors,'missing')})).unavailable,1);
  assert.equal(receipt().comparison.outcome,'inconclusive');
  assert.equal((await collect(options)).matched,1);
  assert.equal(receipt().comparison.outcome,'unchanged');
  assert.equal(JSON.parse(readFileSync(history)).length,3);
  assert.equal(receipt().history,undefined);
  assert.equal(receiptFor(directory,{...report,withheld:true}),null);

  for(let i=0;i<7;i++){
    save({...current,checker:{...checker,tools:{...checker.tools,git:'1.0.'+i}}});
    await collect(options);
  }
  assert.equal(JSON.parse(readFileSync(history)).length,8);
  assert.doesNotMatch(readFileSync(history,'utf8'),/data\.js|sensitive/);
  report.evidence.paths='data.js:1';
  await collect(options);
  assert.equal(receipt().comparison,undefined);
});

test('public version and comparison fields cannot return raw metadata',async t=>{
  const {mirrors,report,project}=setup(t);
  const current=reproduce(report,[project],mirrors);
  const read=record=>{
    writeFileSync(join(mirrors,report.id+'.json'),JSON.stringify(record));
    return receiptFor(mirrors,report);
  };
  const checker={...current.checker,tools:{...current.checker.tools,unknown:'/private'}};
  assert.deepEqual(read({...current,checker}),current);
  assert.equal(read({...current,checker:{...checker,build:'private'}}),null);
  checker.tools.git='/private';
  assert.equal(read({...current,checker}),null);
  assert.equal(read({...current,comparison:{previousBuild:'private',outcome:'unchanged'}}),null);
  assert.equal(read({...current,comparison:{previousBuild:'legacy',outcome:'private'}}),null);
});

test('real sandboxed tools identify only relevant fixture versions',{skip:!process.env.REPLAY_LEAN_HOME},async t=>{
  const {mirrors,report,project}=setup(t);
  report.evidence={replay:'count (2 + 2) = 4\nsha256 - = '+hash('')};
  const options={directory:mirrors,mirrors,projects:[project],read:async()=>({items:[report],total:1})};
  await collect(options);
  const leanHome=process.env.REPLAY_LEAN_HOME;
  await collect({...options,leanHome});
  const receipt=receiptFor(mirrors,report);
  assert.equal(receipt.replay.crossCheck,'confirmed');
  assert.equal(receipt.comparison.outcome,'unchanged');
  assert.equal(receipt.checker.tools.git,undefined);
  assert.match(receipt.checker.tools.lean,/^\d+\.\d+\.\d+(?:-rc\d+)?\+[a-f0-9]{40}$/);
  assert.match(receipt.checker.tools.python,/^\d+\.\d+\.\d+$/);
  assert.equal(JSON.stringify(receipt).includes(leanHome),false);
  assert.equal((await collect({...options,leanHome})).uncited,0);
});

test('rechecks visit the backlog while bounding scans and work per pass',async t=>{
  const {mirrors,report,project}=setup(t);
  const items=Array.from({length:1030},(_,i)=>({...report,id:'r'+i,withheld:i<1000,evidence:{}}));
  const offsets=[];
  const opts={directory:mirrors,mirrors,projects:[project],read:async path=>{
    const offset=Number(new URL(path,'http://localhost').searchParams.get('offset'));
    offsets.push(offset);
    return {items:items.slice(offset,offset+100),total:items.length};
  }};
  assert.equal((await collect(opts)).uncited,0);
  assert.equal(offsets.length,10);
  assert.equal((await collect(opts)).uncited,25);
  assert.deepEqual(offsets.slice(10),[0,1000]);
  assert.equal((await collect(opts)).uncited,5);
  assert.deepEqual(offsets.slice(12),[0,1000]);
  assert.equal((await collect(opts)).uncited,0);
  assert.equal(offsets[15],100);
});

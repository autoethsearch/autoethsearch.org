import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {operations} from './ops/control.mjs';
import {Engine} from './engine.mjs';
import {snapshot,restore} from './ops/backup.mjs';
import {loadCatalog} from './validate.mjs';
import {api} from './api.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {publish} from './ops/publish.mjs';

const projects=[{id:'one',repository:'ethereum/one',revision:'a'.repeat(40),status:'active'},
  {id:'two',repository:'ethereum/two',revision:'b'.repeat(40),status:'active'}];
const ok=value=>({status:200,text:async()=>value+'\n'});

test('Freshness checks follow verified heads and reject malformed, failed, stale and future observations',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  let now=Date.now(),calls=0;
  let second=ok('a'.repeat(40));
  const options={now:()=>now,log:()=>{},request:async(url,init)=>{
    ++calls;
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.Accept,'application/vnd.github.sha');
    assert.match(url,/^https:\/\/api\.github\.com\/repos\/ethereum\/(one|two)\/commits\/HEAD$/);
    return url.includes('/one/')?ok('a'.repeat(40)):second;
  }};
  const ops=operations(db,[...projects,{...projects[0],id:'alias'}],options);
  assert(!ops.ready('one'));
  await Promise.all([ops.refresh(),ops.refresh()]);
  assert.equal(calls,2);
  assert(ops.ready('one'));
  assert(ops.ready('alias'));
  assert(ops.ready('two'));
  assert.equal(ops.head('two'),'a'.repeat(40));
  assert.equal(ops.snapshot().projects[1].state,'current');
  assert.equal(ops.snapshot().mode,'normal');
  const restart=operations(db,projects,options);
  await restart.refresh();
  assert(restart.ready('one'));
  assert.equal(restart.head('two'),'a'.repeat(40));
  assert.equal(calls,2);
  now+=15*60_000;
  second=ok('b'.repeat(40));
  await ops.refresh();
  assert(ops.ready('two'));
  assert.equal(ops.head('two'),'b'.repeat(40));
  now-=1;
  assert(!ops.ready('two'));
  now+=21*60_000;
  assert(!ops.ready('two'));
  assert.equal(ops.head('two'),null);
  for(const bad of [{status:403},ok('abc'),ok('0'.repeat(40)),{status:200,text(){throw Error('offline');}}]){
    second=bad;
    await ops.refresh();
    assert.equal(ops.snapshot().projects[1].state,'unverified');
    assert.equal(ops.head('two'),null);
    now+=5*60_000;
  }
  assert(!ops.ready('unknown'));
  ops.close();
  restart.close();
});
test('A host pause outlasts restarts, stays independent of drift and closes explicitly',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const ops=operations(db,projects,{request:async()=>ok('a'.repeat(40)),log:()=>{}});
  await ops.refresh();
  const notice=ops.open('one','Investigating delays');
  assert(ops.ready('one'));
  const local=ops.open('one','Hold one project',true);
  const all=ops.open('all','Hold the pool',true);
  const other=operations(db,projects);
  assert(!other.ready('one'));
  assert.equal(other.snapshot().paused,true);
  other.closeIncident(all);
  assert(!ops.ready('one'));
  ops.closeIncident(local);
  assert(ops.ready('one'));
  assert(ops.ready('two'));
  ops.closeIncident(notice);
  assert(ops.snapshot().incidents.every(row=>row.status==='resolved'));
  assert.throws(()=>ops.closeIncident(notice));
  assert.throws(()=>ops.open('unknown','Not a project'));
  assert.throws(()=>ops.open('one','<script>'));
});
test('Encrypted off-host archive round trip includes WAL data, checks integrity and clears live credentials',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'ae-ops-'));
  const previous=process.env.GNUPGHOME;
  process.env.GNUPGHOME=dir;
  t.after(()=>{
    try {execFileSync('gpgconf',['--kill','gpg-agent'],{stdio:'ignore'});} catch {}
    if(previous===undefined)delete process.env.GNUPGHOME;
    else process.env.GNUPGHOME=previous;
    rmSync(dir,{recursive:true,force:true});
  });
  const gpg=(...args)=>execFileSync('gpg',['--batch',...args],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
  gpg('--pinentry-mode','loopback','--passphrase','','--quick-generate-key','Offline restore test','rsa2048','encrypt','1d');
  const recipient=gpg('--with-colons','--list-keys').split('\n').find(line=>line.startsWith('fpr:')).split(':')[9];
  const database=join(dir,'live.db');
  const db=new DatabaseSync(database);
  t.after(()=>db.close());
  db.exec('PRAGMA journal_mode=WAL;');
  const catalog=loadCatalog();
  const route=api(db,catalog,{origin:'https://example.org'});
  const server=createServer(async(req,res)=>{
    const data=await route(req,res,new URL(req.url,'https://example.org'));
    res.end(JSON.stringify(data));
  });
  server.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const healthy=async()=>assert((await (await fetch(origin+'/api/health')).json()).ok);
  await healthy();
  db.exec("INSERT INTO sessions(digest,expires) VALUES('session-test',42)");
  let sent;
  const config={database,directory:join(dir,'backups'),recipient,remote:'s3://example.org/test',
    upload(path,uri,sha256){sent={path,uri,sha256};}};
  const [receipt]=await Promise.all([snapshot(config),healthy()]);
  const directory=join(dir,'public');
  const manifest=await publish({origin,directory});
  const exported=JSON.parse(readFileSync(join(directory,manifest.name)));
  assert.equal(exported.projects.length,catalog.length);
  assert.equal(exported.audit.count,0);
  assert.equal(receipt.uri,sent.uri);
  assert.equal(receipt.sha256,sent.sha256);
  assert(!readFileSync(sent.path).includes('SQLite format'));
  const output=join(dir,'copy.db');
  await assert.rejects(restore(sent.path,'0'.repeat(64),output),/checksum/);
  assert(!existsSync(output));
  const counts=await restore(sent.path,sent.sha256,output);
  await healthy();
  assert.equal(counts.ar_projects,catalog.length);
  assert.deepEqual(counts,receipt.counts);
  const copy=new DatabaseSync(output,{readOnly:true});
  assert.equal(copy.prepare('SELECT count(*) n FROM sessions').get().n,0);
  copy.close();
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n,1);
  await assert.rejects(restore(sent.path,sent.sha256,database),/unused/);
  await assert.rejects(snapshot({...config,upload(){throw Error('Outage');}}),/Outage/);
  assert.equal(JSON.parse(readFileSync(join(config.directory,'latest.json'))).name,receipt.name);
});

test('A standalone catalog publishes only allowlisted fields, with the referenced archive first',async t=>{
  const {createHash}=await import('node:crypto');
  const directory=mkdtempSync(join(tmpdir(),'ae-static-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const now=Date.now();
  const state={now:new Date(now).toISOString(),operations:{projects:[{id:'one',head:'c'.repeat(40)}]},projects:[{...projects[0],name:'A & B',
    tasks:[{id:'one',title:'<script> & note',question:'private'}]}],
    tasks:[{id:'one',project:'one',revision:projects[0].revision,status:'open',author:'private'},
      {id:'extra',project:'one',revision:projects[0].revision,title:'private'}],
    results:[{body:'private'}],users:[{name:'private'}]};
  const uploaded=[];
  const opts={directory,now,read:async path=>path==='/api/state'?state:{ok:true,count:1,head:'a'.repeat(64)},remote:'s3://example.org/public',upload:(_,__,name)=>uploaded.push(name)};
  const manifest=await publish(opts);
  assert.deepEqual(uploaded,[manifest.name,'index.html','manifest.json']);
  const html=readFileSync(join(directory,'index.html'),'utf8');
  assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/private|<script>/);
  const bytes=readFileSync(join(directory,manifest.name));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.sha256);
  assert(!bytes.includes('private'));
  assert.equal(JSON.parse(bytes).projects[0].sourceRevision,'c'.repeat(40));
  assert(html.includes('c'.repeat(40)));
  state.operations.projects[0].head='<bad>';
  await assert.rejects(publish(opts),/Invalid source commit/);
  state.operations.projects[0].head=null;
  await assert.rejects(publish({...opts,now:now+600_000}),/stale/);
  state.me='user';
  await assert.rejects(publish(opts),/stale/);
  assert.equal(readFileSync(join(directory,'index.html'),'utf8'),html);
});

test('Monitor reports outages once, reminds after an hour and delivers a recovery',async t=>{
  const {inspect,report}=await import('./ops/monitor.mjs');
  const dir=mkdtempSync(join(tmpdir(),'ae-watch-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'status.json');
  const now=Date.now();
  const source={'/':'Autoethsearch','/api/health':{ok:true,projects:1},
    '/api/v1/status':{operations:{ready:true,projects:[{id:'one',state:'current',checkedAt:new Date(now).toISOString()}]}}};
  const read=async path=>source[path];
  const notices=[];
  const alert=msg=>notices.push(JSON.parse(msg));
  const healthy=await inspect({read,now});
  assert(healthy.ok);
  await report(file,healthy,alert);
  assert.equal(notices.length,0);
  const failure=await inspect({read,now:now+21*60_000,backup:join(dir,'missing')});
  assert.deepEqual(failure.issues,['backup','upstream-one']);
  await report(file,failure,alert);
  await report(file,failure,alert);
  assert.equal(notices.length,1);
  await report(file,{...failure,checkedAt:new Date(now+82*60_000).toISOString()},alert);
  assert.equal(notices.length,2);
  await report(file,healthy,alert);
  assert.equal(notices.length,3);
  assert.equal(notices[2].ok,true);
  assert.deepEqual((await inspect({read:async()=>{throw Error('offline');}})).issues,['database','homepage','status']);
});

test('freshness monitor pins new assignments and reports changes without interrupting ongoing work',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const project={...projects[0],name:'One',summary:'Example',tasks:[
    {id:'sample',title:'Sample',question:'Which dataset?',kind:'proof',points:8}
  ]};
  let time=Date.now(),head='b'.repeat(40);
  const now=()=>time;
  const ops=operations(db,[project],{now,log:()=>{},request:async()=>head?ok(head):{status:503}});
  const engine=new Engine(db,[project],{ops,now});
  assert.equal(engine.next('author',project.id),null);
  await ops.refresh();
  const first=engine.next('author',project.id);
  assert.equal(first.sourceRevision,head);
  head='c'.repeat(40);
  time+=15*60_000;
  await ops.refresh();
  const beat=engine.heartbeat('author',first.id);
  assert.equal(beat.sourceRevision,first.sourceRevision);
  assert.equal(beat.latestRevision,head);
  assert.equal(engine.next('second',project.id).sourceRevision,head);
  const incident=ops.open(project.id,'Maintenance',true);
  assert.equal(engine.next('third',project.id),null);
  assert.throws(()=>engine.heartbeat('author',first.id,false,head),{status:409});
  ops.closeIncident(incident);
  assert.equal(engine.heartbeat('author',first.id,false,head).sourceRevision,head);
  time+=15*60_000;
  head=null;
  await ops.refresh();
  assert.equal(engine.next('third',project.id),null);
  assert.equal(engine.heartbeat('author',first.id).latestRevision,null);
  assert.equal(engine.snapshot().tasks[0].sourceRevision,null);
});

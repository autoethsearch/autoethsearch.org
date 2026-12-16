import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync,chmodSync,utimesSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {checkEncryption} from './ops/recovery.mjs';
import {inspect,report} from './ops/monitor.mjs';
import {notify} from './ops/alert.mjs';

function workspace(t) {
  const dir=mkdtempSync(join(tmpdir(),'ae-readiness-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

const now=Date.now();
const iso=new Date(now).toISOString();
const read=async path=>({
  '/':'Autoethsearch','/api/health':{ok:true,projects:1},
  '/api/v1/status':{operations:{ready:true,projects:[{id:'one',state:'current',checkedAt:iso}]}}
})[path];

test('local snapshot checks verify a private, recent SQLite file and fail on corruption',async t=>{
  const localBackup=workspace(t);
  const check=async()=> (await inspect({now,read,localBackup})).issues;
  assert.deepEqual(await check(),['local-backup']);
  const path=join(localBackup,'2026-01-01T10-15-00.db');
  const db=new DatabaseSync(path);
  db.exec('CREATE TABLE users(id INTEGER PRIMARY KEY)');
  db.close();
  chmodSync(path,0o600);
  assert.deepEqual(await check(),[]);
  const old=new Date(now-36*60000);
  utimesSync(path,old,old);
  assert.deepEqual(await check(),['local-backup']);
  writeFileSync(path,'corrupt');
  assert.deepEqual(await check(),['local-backup']);
});

test('recent receipts do not mask corrupt ciphertext, missing exports or traversal',async t=>{
  const dir=workspace(t);
  const backup=join(dir,'latest.json');
  const archive=join(dir,'manifest.json');
  const name=iso.replaceAll(':','-')+'-12345678-1234-1234-1234-123456789abc.sqlite.gpg';
  const sha256=createHash('sha256').update('content').digest('hex');
  const catalog='catalog-'+sha256+'.json';
  const receipt={createdAt:iso,name,uri:'s3://example.org/private/'+name,sha256};
  const check=async()=> (await inspect({now,read,backup,archive})).issues;
  writeFileSync(backup,JSON.stringify(receipt));
  writeFileSync(archive,JSON.stringify({createdAt:iso,name:catalog,sha256}));
  writeFileSync(join(dir,name),'content');
  writeFileSync(join(dir,catalog),'content');
  assert.deepEqual(await check(),[]);
  writeFileSync(backup,JSON.stringify({...receipt,name:'../'+name,uri:'s3://example.org/private/../'+name}));
  assert.deepEqual(await check(),['backup']);
  writeFileSync(backup,JSON.stringify(receipt));
  writeFileSync(join(dir,name),'modified');
  rmSync(join(dir,catalog));
  assert.deepEqual(await check(),['backup','static-export']);
});

test('readiness exercises encryption only with an operator-provided public key',t=>{
  const GNUPGHOME=workspace(t);
  const config={GNUPGHOME,BACKUP_RECIPIENT:'a'.repeat(40),BACKUP_REMOTE:'s3://example.org/private'};
  const calls=[];
  function run(bin,args,opts){
    assert.equal(bin,'gpg');
    assert.equal(opts.input,'Autoethsearch encryption check');
    calls.push(args);
    return args.includes('--encrypt')?'encrypted':'';
  }
  checkEncryption(config,run);
  assert.equal(calls.length,2);
  assert(calls[0].includes('--list-secret-keys'));
  assert(calls[1].includes(config.BACKUP_RECIPIENT));
  assert.throws(()=>checkEncryption(config,()=> 'sec:fake'),/private keyring/);
  assert.throws(()=>checkEncryption({...config,BACKUP_RECIPIENT:''},run),/fingerprint/);
  assert.throws(()=>checkEncryption({...config,BACKUP_REMOTE:''},run),/prefix/);
  assert.throws(()=>checkEncryption(config,()=>''),/failed/);
});

test('alerts contain only incident codes, suppress redirects and retry failed delivery',async t=>{
  const dir=workspace(t);
  const file=join(dir,'destination');
  const state=join(dir,'state');
  const result={ok:false,checkedAt:iso,issues:['local-backup','private message'],user:'private'};
  for(const host of ['hooks.slack.com','discord.com','receiver.invalid']){
    writeFileSync(file,'https://'+host+'/fake',{mode:0o600});
    await notify(file,result,async(url,request)=>{
      assert.equal(url.hostname,host);
      assert.equal(request.redirect,'error');
      assert(!request.body.includes('private'));
      assert(request.body.includes('local-backup'));
      return new Response(null,{status:204});
    });
  }
  let tries=0;
  const deliver=()=>notify(file,result,async()=>{
    if(++tries===1)throw Error('secret URL');
    return new Response(null,{status:204});
  });
  await assert.rejects(report(state,result,deliver),e=>!e.message.includes('secret URL'));
  await report(state,result,deliver);
  await report(state,result,deliver);
  assert.equal(tries,2);
  chmodSync(file,0o640);
  await assert.rejects(deliver(),/delivery failed/);
  assert.equal(tries,2);
});

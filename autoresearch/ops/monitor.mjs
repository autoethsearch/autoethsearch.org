// Run from a separate failure domain for public checks. No account/session needed.
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdirSync,existsSync} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {atomic,endpoint,recent} from './common.mjs';

export async function inspect({origin,read=endpoint(origin),now=Date.now(),backup,archive}={}) {
  const issues=[];
  const [home,health,status]=await Promise.allSettled(['/','/api/health','/api/v1/status'].map(path=>read(path)));
  if(!home.value?.includes('Autoethsearch'))issues.push('homepage');
  if(health.value?.ok!==true||!(health.value.projects>0))issues.push('database');
  const ops=status.value?.operations;
  if(!ops||!Array.isArray(ops.projects)||ops.projects.length!==health.value?.projects)issues.push('status');
  else {
    if(!ops.ready)issues.push('no-ready-projects');
    for(const p of ops.projects) {
      if(!/^[a-z][a-z0-9-]{0,47}$/.test(p.id)){issues.push('catalog');continue;}
      if(p.state==='paused')continue;
      if(p.state!=='current'||!recent(p.checkedAt,now,20))issues.push('upstream-'+p.id);
    }
    if(ops.incidents?.some(i=>i.status==='open'))issues.push('open-incidents');
  }
  for(const [path,key] of [[backup,'backup'],[archive,'static-export']]){
    if(!path)continue;
    try {
      const row=JSON.parse(readFileSync(path,'utf8'));
      if(!recent(row.createdAt,now,35)||!/^[a-f0-9]{64}$/.test(row.sha256)||
        (key==='backup'&&!row.uri?.startsWith('s3://')))issues.push(key);
    } catch {issues.push(key);}
  }
  return {checkedAt:new Date(now).toISOString(),ok:!issues.length,issues:issues.sort()};
}

export async function report(stateFile,result,alert) {
  const previous=existsSync(stateFile)?JSON.parse(readFileSync(stateFile,'utf8')):null;
  const changed=JSON.stringify(previous?.issues??[])!==JSON.stringify(result.issues);
  const reminder=!result.ok&&!recent(previous?.alertedAt,Date.parse(result.checkedAt),60);
  const message={...result,alertedAt:previous?.alertedAt??null};
  if((changed||reminder)&&alert){
    await alert(JSON.stringify(result)+'\n');
    message.alertedAt=result.checkedAt;
  }
  mkdirSync(dirname(stateFile),{recursive:true,mode:0o700});
  atomic(stateFile,JSON.stringify(message)+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {PUBLIC_ORIGIN,MONITOR_STATE,BACKUP_RECEIPT,EXPORT_MANIFEST,ALERT_PROGRAM}=process.env;
  if(!MONITOR_STATE)throw Error('Set MONITOR_STATE to a private, persistent status file');
  const result=await inspect({origin:PUBLIC_ORIGIN,backup:BACKUP_RECEIPT,archive:EXPORT_MANIFEST});
  if(!result.ok)process.exitCode=1;
  console.log(JSON.stringify(result));
  if(ALERT_PROGRAM&&!isAbsolute(ALERT_PROGRAM))throw Error('ALERT_PROGRAM must be an absolute executable path');
  await report(MONITOR_STATE,result,ALERT_PROGRAM?(input)=>execFileSync(ALERT_PROGRAM,[],
    {input,stdio:['pipe','ignore','ignore'],timeout:15_000}):undefined);
}

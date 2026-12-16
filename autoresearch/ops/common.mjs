import {randomUUID} from 'node:crypto';
import {writeFileSync,renameSync,rmSync} from 'node:fs';

export function atomic(file,body) {
  const part=file+'.'+randomUUID()+'.tmp';
  try {
    writeFileSync(part,body,{mode:0o600,flag:'wx'});
    renameSync(part,file);
  } finally {rmSync(part,{force:true});}
}

export function endpoint(origin='https://autoethsearch.org') {
  const url=new URL(origin);
  if(url.origin!==origin||!(url.protocol==='https:'||
    (url.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(url.hostname))))throw Error('Use an exact HTTPS origin');
  return async path=>{
    const response=await fetch(origin+path,{signal:AbortSignal.timeout(15_000),redirect:'error',cache:'no-store'});
    if(response.status!==200)throw Error('Unavailable endpoint');
    return path==='/'?response.text():response.json();
  };
}

export function recent(iso,now,minutes) {
  const age=now-Date.parse(iso);
  return age>=-60_000&&age<=minutes*60_000;
}

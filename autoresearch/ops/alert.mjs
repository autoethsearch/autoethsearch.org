// Treat the whole destination URL as a secret. Never log it, follow a redirect,
// forward an upstream message or store contributor data in an alert.
import {lstatSync,readFileSync} from 'node:fs';

export async function notify(file,result,request=fetch) {
  try {
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.size>4096||(stat.mode&0o077))throw Error();
    const url=new URL(readFileSync(file,'utf8').trim());
    if(url.protocol!=='https:'||url.username||url.password||url.hash)throw Error();
    const issues=[...new Set(result.issues.map(i=>
      /^(homepage|database|status|no-ready-projects|catalog|upstream-[a-z][a-z0-9-]{0,47}|open-incidents|backup|local-backup|static-export)$/.test(i)?i:'unknown'))];
    const checkedAt=new Date(result.checkedAt).toISOString();
    const message='Autoethsearch '+(result.ok?'recovered':'needs attention · '+issues.join(', ').slice(0,1200))+' · '+checkedAt;
    const payload=url.hostname==='discord.com'?{content:message,allowed_mentions:{parse:[]}}:
      url.hostname==='hooks.slack.com'?{text:message}:{service:'autoethsearch',ok:!!result.ok,issues,checkedAt};
    const response=await request(url,{method:'POST',headers:{'Content-Type':'application/json'},
      redirect:'error',signal:AbortSignal.timeout(10000),body:JSON.stringify(payload)});
    await response.body?.cancel();
    if(!response.ok)throw Error();
  } catch {
    throw Error('Alert delivery failed. Check the private webhook file and receiver.');
  }
}

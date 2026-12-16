import { protocol as previous } from './releases/v0.2.mjs';
import { protocol as current, guideHash } from './releases/v0.3.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { protocol as original } from './releases/v0.1.mjs';

export const sha256=value=>createHash('sha256').update(value).digest('hex');
const history=[
  {version:'0.1',render:original,source:'4086954cd2363aaf8577eed3f7d9c27121c33b186eaa18226178d671d22e6dd4'},
  {version:'0.2',render:previous,source:'f0503b03793a0dd2df3f20131eb29fb3aa1ae15f8eef628e176499423b396d63'},
  {version:'0.3',render:current,source:'f9bbf6c0e50d0cac1edc76472e2806689046a86d1bd1e2dcd900bb7cf67678da'}
];

export function releaseFiles(origin) {
  const files=new Map();
  const records=history.map(({version,render,source})=>{
    const url='/releases/protocol-v'+version+'.txt';
    const text=render(origin,{project:'all'});
    files.set(url,text);
    files.set(url+'.sha256',sha256(text)+'  '+url.split('/').pop()+'\n');
    return {version,url,sha256:sha256(text),source};
  });
  const active=records.at(-1);
  const guide='/releases/agent-v0.2.txt';
  const text=readFileSync(new URL('.'+guide,import.meta.url));
  if(sha256(text)!==guideHash) throw Error('Agent guide digest mismatch');
  files.set(guide,text);
  files.set(guide+'.sha256',guideHash+'  agent-v0.2.txt\n');
  for(const entry of records.slice(1)) Object.assign(entry,{guide,guideSha256:guideHash});
  if(sha256(readFileSync(new URL('./protocol.mjs',import.meta.url)))!==active.source) throw Error('Protocol source does not match the current release');
  files.set('/releases/index.json',JSON.stringify({current:active.version,records}));
  return files;
}

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { protocol as original } from './releases/v0.1.mjs';

export const sha256=value=>createHash('sha256').update(value).digest('hex');
const history=[
  {version:'0.1',render:original,source:'4086954cd2363aaf8577eed3f7d9c27121c33b186eaa18226178d671d22e6dd4'}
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
  if(sha256(readFileSync(new URL('./protocol.mjs',import.meta.url)))!==active.source) throw Error('Protocol source does not match the current release');
  files.set('/releases/index.json',JSON.stringify({current:active.version,records}));
  return files;
}

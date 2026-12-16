import * as v02 from './releases/v0.2.mjs';
import * as v03 from './releases/v0.3.mjs';
import * as v04 from './releases/v0.4.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { protocol as original } from './releases/v0.1.mjs';

export const sha256=value=>createHash('sha256').update(value).digest('hex');
const history=[
  {version:'0.1',render:original,source:'4086954cd2363aaf8577eed3f7d9c27121c33b186eaa18226178d671d22e6dd4'},
  {version:'0.2',render:v02.protocol,guideVersion:'0.2',guideHash:v02.guideHash,source:'f0503b03793a0dd2df3f20131eb29fb3aa1ae15f8eef628e176499423b396d63'},
  {version:'0.3',render:v03.protocol,guideVersion:'0.2',guideHash:v03.guideHash,source:'f9bbf6c0e50d0cac1edc76472e2806689046a86d1bd1e2dcd900bb7cf67678da'},
  {version:'0.4',render:v04.protocol,guideVersion:'0.4',guideHash:v04.guideHash,source:'679d08681d8c1c8ac2be86ca3e6f75025587338abd35e29aa34018d8eeebe1cd'}
];

export function releaseFiles(origin) {
  const files=new Map();
  const records=history.map(({version,render,source,guideVersion,guideHash})=>{
    const url='/releases/protocol-v'+version+'.txt';
    const text=render(origin,{project:'all'});
    files.set(url,text);
    files.set(url+'.sha256',sha256(text)+'  '+url.split('/').pop()+'\n');
    const record={version,url,sha256:sha256(text),source};
    if(guideVersion) {
      const filename='agent-v'+guideVersion+'.txt';
      const guide='/releases/'+filename;
      const bytes=files.get(guide)??readFileSync(new URL('.'+guide,import.meta.url));
      if(sha256(bytes)!==guideHash) throw Error('Agent guide digest mismatch for Join v'+version);
      files.set(guide,bytes);
      files.set(guide+'.sha256',guideHash+'  '+filename+'\n');
      Object.assign(record,{guide,guideSha256:guideHash});
    }
    return record;
  });
  const active=records.at(-1);
  if(sha256(readFileSync(new URL('./protocol.mjs',import.meta.url)))!==active.source) throw Error('Protocol source does not match the current release');
  files.set('/releases/index.json',JSON.stringify({current:active.version,records}));
  return files;
}

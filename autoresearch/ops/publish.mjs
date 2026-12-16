// Publish standalone, read-only HTML and a content-addressed public catalog.
// This deliberately excludes all human-authored reports, accounts and messages.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync,readdirSync,rmSync,statSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {atomic,endpoint,recent} from './common.mjs';

const escape=text=>String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const states=new Set(['open','leased','review','done','paused']);
const slug=/^[a-z][a-z0-9-]{0,47}$/;
const sha=/^[a-f0-9]{40}$/;
function projectRow(project,tasks,operations) {
  const sourceRevision=operations?.projects?.find(row=>row.id===project.id)?.head??null;
  if(sourceRevision!==null&&(typeof sourceRevision!=='string'||!sha.test(sourceRevision)))throw Error('Invalid source commit');
  if(!slug.test(project.id)||!sha.test(project.revision)||typeof project.name!=='string'||
    !['active','paused'].includes(project.status)||!Array.isArray(project.tasks))throw Error('Invalid public catalog');
  const board=new Map(tasks.filter(t=>t.project===project.id&&t.revision===project.revision).map(t=>[t.id,t.status]));
  const questions=project.tasks.map(t=>{
    const status=board.get(t.id);
    if(!slug.test(t.id)||!states.has(status)||typeof t.title!=='string')throw Error('Incomplete board');
    return {id:t.id,title:t.title,status};
  });
  return {id:project.id,name:project.name,revision:project.revision,sourceRevision,status:project.status,tasks:questions};
}
const styles=`
  :root{color-scheme:light dark;--ink:#221f3c;--paper:#f8f7ff;--panel:white;--link:#5441c8;--line:#e4e0ff}
  @media(prefers-color-scheme:dark){:root{--ink:#eeeafc;--paper:#14121f;--panel:#201c32;--link:#cbbaff;--line:#38314f}}
  body{margin:0 auto;padding:2rem max(1rem,4vw);max-width:60rem;font:1rem/1.6 system-ui;color:var(--ink);background:var(--paper)}
  h1,h2{margin:0;line-height:1.2;letter-spacing:-.03em}
  a{color:var(--link)}
  section{margin:1rem 0;padding:1.5rem;border:1px solid var(--line);border-radius:1rem;background:var(--panel);overflow-wrap:anywhere}
  ul{padding:0;list-style:none;margin:0}
  li{padding:.75rem 0;border-top:1px solid var(--line)}
`;
function page(snapshot,filename,origin) {
  const hash=createHash('sha256').update(styles).digest('base64');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'sha256-${hash}'">
<style>${styles}</style>
<title>Research snapshot · Autoethsearch</title></head>
<body><main><h1>Autoethsearch</h1>
<p>Read-only snapshot of the project catalog at <time>${escape(snapshot.createdAt)}</time>.
Availability may have changed. <a href="${origin}/">Check the live site</a> to join or submit work.</p>
${snapshot.projects.map(p=>`<section><h2>${escape(p.name)}</h2>
<p>${p.status==='paused'?'Paused · ':''}Latest verified commit ${p.sourceRevision?'<code>'+p.sourceRevision+'</code>':'unavailable'}</p>
<ul>${p.tasks.map(t=>`<li>${escape(t.title)} · ${t.status}</li>`).join('')}</ul></section>`).join('\n')}
<p><a href="${filename}">Download the catalog as JSON</a></p></main></body></html>\n`;
}
function send(remote,path,name) {
  const match=/^s3:\/\/([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\/([\w./-]+)$/.exec(remote);
  if(!match)throw Error('Use s3://bucket/prefix for public exports');
  execFileSync('aws',['s3api','put-object','--bucket',match[1],'--key',match[2].replace(/\/$/,'')+'/'+name,
    '--body',resolve(path),'--content-type',name.endsWith('.html')?'text/html; charset=utf-8':'application/json',
    '--cache-control',name.startsWith('catalog-')?'public,max-age=31536000,immutable':'public,max-age=60,must-revalidate',
    '--no-cli-pager'],{timeout:60_000,stdio:'ignore'});
}
export async function publish({origin='https://autoethsearch.org',directory,remote,upload=send,now=Date.now(),read=endpoint(origin)}) {
  endpoint(origin); // Also validate the rendered link when a reader is injected.
  const data=await read('/api/state');
  const {ok,count,head}=await read('/api/v1/audit/verify');
  if(!ok||!Number.isSafeInteger(count)||count<0||(count===0?head!=='':!/^[a-f0-9]{64}$/.test(head)))
    throw Error('Could not verify the audit checkpoint');
  if(!recent(data.now,now,5)||data.me||!data.projects?.length||!Array.isArray(data.tasks))throw Error('Missing or stale public state');
  const snapshot={createdAt:data.now,audit:{count,head},projects:data.projects.map(p=>projectRow(p,data.tasks,data.operations))};
  const json=JSON.stringify(snapshot)+'\n';
  const sha256=createHash('sha256').update(json).digest('hex');
  const name='catalog-'+sha256+'.json';
  const manifest={createdAt:snapshot.createdAt,sha256,name};
  mkdirSync(directory,{recursive:true,mode:0o700});
  const path=join(directory,name);
  atomic(path,json);
  atomic(join(directory,'index.html'),page(snapshot,name,origin));
  atomic(join(directory,'manifest.json'),JSON.stringify(manifest)+'\n');
  // A local snapshot should not grow unbounded during long outages.
  const obsolete=readdirSync(directory).filter(n=>/^catalog-[a-f0-9]{64}\.json$/.test(n)&&n!==name);
  if(obsolete.length>=96){
    const oldest=obsolete.map(n=>({n,time:statSync(join(directory,n)).mtimeMs})).sort((a,b)=>a.time-b.time);
    for(const {n} of oldest.slice(0,-95))rmSync(join(directory,n));
  }
  // Write references only after the referenced digest has arrived.
  if(remote)for(const file of [name,'index.html','manifest.json'])await upload(remote,join(directory,file),file);
  return manifest;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {PUBLIC_ORIGIN,EXPORT_DIR,EXPORT_REMOTE}=process.env;
  if(!EXPORT_DIR)throw Error('Set EXPORT_DIR to a dedicated public snapshot directory');
  console.log(JSON.stringify(await publish({origin:PUBLIC_ORIGIN,directory:EXPORT_DIR,remote:EXPORT_REMOTE})));
}

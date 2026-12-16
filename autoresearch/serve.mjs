import { rpc } from './mcp.mjs';
import { assess } from './research.mjs';
import { receiptFor } from './ops/reproduce.mjs';
import { operations } from './ops/control.mjs';
import { createServer } from 'node:http';
import { readFileSync, unlinkSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { releaseFiles, sha256 } from './release.mjs';
import { loadCatalog } from './validate.mjs';
import { check } from './auth.mjs';
import { api } from './api.mjs';
import { discovery } from './discovery.mjs';
import { activityFeed } from './atom.mjs';

function resources(projects,cardDir) {
  const assets=new Map();
  function add(path,type,file=path.slice(1)) {
    const bytes=readFileSync(new URL(file,import.meta.url));
    assets.set(path,{type,bytes,gzip:bytes.length>1000&&!type.includes('woff')&&!type.includes('webp')?gzipSync(bytes):null});
  }
  add('/','text/html; charset=utf-8','index.html');
  if(cardDir) for(const card of ['lean-sphincs','lean-xmss','lean-vm','all'])
    add('/share/'+card+'.jpg','image/jpeg',cardDir+'/'+card+'.jpg');
  add('/commons.css','text/css');
  add('/commons-ui.mjs','text/javascript');
  add('/decisions-ui.mjs','text/javascript');
  add('/theme.js','text/javascript');
  for(const name of ['styles','universe','home','work','explore','people','guide']) add('/'+name+'.css','text/css');
  for(const name of ['app','universe','universe-sky','universe-layout','fleet','evidence','ui','schema','proposal','home','work','explore','people','guide']) add('/'+name+'.mjs','text/javascript');
  for(const name of ['orbit','mark']) add('/'+name+'.svg','image/svg+xml');
  add('/tree.svg','image/svg+xml','../site/src/assets/tree.svg');
  for(const font of ['dm-sans','instrument-serif-italic']) add('/'+font+'.woff2','font/woff2','../site/src/assets/'+font+'.woff2');
  add('/sphinx.webp','image/webp','../site/src/assets/sphinx.webp');
  add('/architecture','text/plain; charset=utf-8','ARCHITECTURE.md');
  add('/contributing.txt','text/plain; charset=utf-8','CONTRIBUTING.md');
  add('/example.json','application/json','examples/hegota.json');
  assets.set('/projects.json',{type:'application/json',bytes:JSON.stringify(projects)});
  return assets;
}
async function readBody(req,origin) {
  check(req.headers.origin===origin || (req.headers.origin===undefined && !req.headers.cookie &&
    (req.headers.authorization || ['/api/pair/start','/api/v1/pair/start','/api/v1/mcp'].includes(new URL(req.url,origin).pathname))),403,'Use the same site for this action.');
  check(req.headers['content-type']?.split(';')[0]==='application/json',415,'Send JSON.');
  let size=0;
  const chunks=[];
  for await (const chunk of req) {
    size+=chunk.length;
    check(size<=24576,413,'Message too large.');
    chunks.push(chunk);
  }
  let body;
  try {body=JSON.parse(Buffer.concat(chunks).toString());} catch {}
  check(body && typeof body==='object' && !Array.isArray(body),400,'Expected a JSON object.');
  return body;
}
export function application(db,options) {
  const {origin,projects=loadCatalog()}=options;
  check(new URL(origin).origin===origin,500,'Configure one exact origin.');
  const releases=releaseFiles(origin);
  const route=api(db,projects,options);
  const assets=resources(projects,options.cardDir);
  const pageFor=discovery(origin,projects,assets.get('/').bytes.toString(),!!options.cardDir);
  assets.delete('/');
  const limits=new Map();
  function throttle(req,path) {
    const ip=options.tunnel?req.headers['cf-connecting-ip']:req.socket.remoteAddress;
    const key=(ip||'unknown')+':'+path;
    const now=Date.now();
    if(limits.size>1024) for(const [k,v] of limits) if(v.end<now) limits.delete(k);
    let slot=limits.get(key);
    if(!slot || slot.end<now) {
      check(limits.size<5000,429,'Please try again in a minute.');
      slot={count:0,end:now+60000};
      limits.set(key,slot);
    }
    check(++slot.count<=(path==='session'?12:60),429,'Please try again in a minute.');
  }
  return createServer({requestTimeout:15000,headersTimeout:12000},async(req,res)=>{
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' https://avatars.githubusercontent.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'");
    res.setHeader('Cache-Control','no-store');
    const json=(status,item)=>res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(item));
    try {
      check(['GET','HEAD','POST'].includes(req.method),405,'Unsupported method.');
      const url=new URL(req.url,origin);
      // One renderer and one approval boundary for both public URLs.
      if(url.pathname==='/join.txt') {
        check(req.method!=='POST',405,'Use a read request.');
        url.pathname='/protocol.txt';
      }
      const path=url.pathname;
      check(url.origin===origin && req.headers.host===url.host,400,'Unexpected host.');
      if(req.method!=='POST' && releases.has(path)) {
        res.setHeader('Content-Type',path.endsWith('.json')?'application/json':'text/plain; charset=utf-8');
        return res.end(releases.get(path));
      }
      const gzip=/\bgzip\b/.test(req.headers['accept-encoding']);
      if(path.startsWith('/api/')||['/login/github','/auth/github/callback','/protocol.txt'].includes(path)) {
        if(req.method==='POST'||path==='/login/github') throttle(req,['/api/guest','/api/v1/guest','/api/pair/start','/api/v1/pair/start','/login/github'].includes(path)?'session':'action');
        const body=req.method==='POST'?await readBody(req,origin):null;
        if(path==='/api/v1/mcp') {
          check(req.method==='POST',405,'Use POST for stateless MCP.');
          // No caller identity flows into MCP, even with same-origin credentials.
          const reply=rpc(body,{origin,validate:assess,read:()=>route({method:'GET',headers:{}},res,new URL('/api/v1/snapshot',origin))});
          if(!reply) return res.writeHead(202).end();
          return json(200,reply);
        }
        const receipt=/^\/api\/v1\/results\/([a-zA-Z0-9_-]+)\/citations$/.exec(path);
        if(receipt && req.method!=='POST'){
          const row=await route({method:'GET',headers:{}},res,new URL('/api/v1/results/'+receipt[1],origin));
          const current=receiptFor(options.evidenceDir,row);
          check(current,404,'No current citation receipt.');
          return json(200,current);
        }
        const output=await route(req,res,url,body);
        if(res.writableEnded) return;
        if(path==='/protocol.txt') return res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','X-Protocol-SHA256':sha256(output)}).end(output);
        if(gzip && path==='/api/state') return res.writeHead(200,{'Content-Type':'application/json','Content-Encoding':'gzip'}).end(gzipSync(JSON.stringify(output)));
        return json(200,output);
      }
      check(req.method!=='POST',405,'Use a read request.');
      if(path==='/activity.xml'||path==='/news.xml') {
        res.setHeader('Content-Type','application/atom+xml; charset=utf-8');
        return res.end(req.method==='HEAD' ? undefined : activityFeed(db,origin,url));
      }
      const page=/^\/(?:[a-zA-Z0-9_-]+\/){0,2}[a-zA-Z0-9_-]*\/?$/.test(path) && path.length<=160;
      const asset=assets.get(path) || ((page || ['/robots.txt','/sitemap.xml','/llms.txt','/llms-full.txt'].includes(path)) && pageFor(path));
      if(asset?.index || asset?.type==='image/jpeg') res.removeHeader('X-Robots-Tag');
      if(asset?.index && gzip) asset.gzip=gzipSync(asset.bytes);
      check(asset,404,'Page not found.');
      if(asset.type!=='text/html; charset=utf-8') res.setHeader('Cache-Control','private, max-age=60');
      res.setHeader('Content-Type',asset.type);
      res.setHeader('Vary','Accept-Encoding');
      if(asset.gzip && gzip) {res.setHeader('Content-Encoding','gzip');res.end(asset.gzip);}
      else res.end(asset.bytes);
    } catch(error) {
      if(error.status===429) res.setHeader('Retry-After','60');
      if(!res.headersSent) json(error.status||500,{error:error.status?error.message:'Unable to complete this request.'});
      if(!error.status) console.error('Request failed',error.code||error.name);
    }
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const {PORT='4577',PUBLIC_ORIGIN,SOCKET_PATH,DB_PATH=':memory:',EXAMPLES,GITHUB_CLIENT_ID,GITHUB_CLIENT_SECRET,CATALOG_PATH}=process.env;
  const origin=PUBLIC_ORIGIN||'http://127.0.0.1:'+PORT;
  const db=new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=2000;');
  const projects=loadCatalog(CATALOG_PATH);
  const ops=operations(db,projects,{monitor:!!SOCKET_PATH || process.env.CHECK_UPSTREAM==='1'});
  const app=application(db,{origin,ops,projects,evidenceDir:process.env.EVIDENCE_DIR,cardDir:process.env.CARD_DIR,tunnel:!!SOCKET_PATH,examples:EXAMPLES==='1',
    github:{id:GITHUB_CLIENT_ID,secret:GITHUB_CLIENT_SECRET}});
  if(SOCKET_PATH) {
    try {unlinkSync(SOCKET_PATH);} catch(e) {if(e.code!=='ENOENT') throw e;}
    app.listen(SOCKET_PATH);
  } else app.listen(Number(PORT),'127.0.0.1');
  app.on('listening',()=>console.log('Autoethsearch on '+origin));
}

import {crossCheck,crossCheckVersion} from './cross-check.mjs';
// Offline verification of public citations. No checkout, filters, builds,
// source execution, tool installation, user-selected remotes or shell.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,realpathSync,lstatSync,mkdirSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {loadCatalog} from '../validate.mjs';
import {atomic,endpoint} from './common.mjs';

const worker=fileURLToPath(new URL('./check-bytes.mjs',import.meta.url));
const replayWorker=fileURLToPath(new URL('../replay.mjs',import.meta.url));
const sha=/^[a-f0-9]{40}$/;
const digest=/^[a-f0-9]{64}$/;
const limit=1024*1024;
const statuses=['matched','mismatch','unavailable','uncited'];
const options={timeout:3000,maxBuffer:limit,stdio:['pipe','pipe','ignore'],cwd:'/',
  env:{PATH:'/usr/bin:/bin',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',
    GIT_NO_LAZY_FETCH:'1',GIT_ALLOW_PROTOCOL:'',GIT_LITERAL_PATHSPECS:'1',GIT_TERMINAL_PROMPT:'0'}};

// Fingerprint only the code that interprets the evidence. An unrelated site
// release should not invalidate every receipt. Tool probes run in the worker
// only, at most once per tool per collection pass.
const sources=['./reproduce.mjs','./check-bytes.mjs','../replay.mjs','./cross-check.mjs'];
const build=createHash('sha256').update(JSON.stringify(sources.map(name=>
  [name,createHash('sha256').update(readFileSync(new URL(name,import.meta.url))).digest('hex')]))).digest('hex');

function gitVersion(){
  try {
    const text=execFileSync('git',['--version'],options).toString().trim();
    return /^git version (\d+\.\d+\.\d+)$/.exec(text)?.[1]??'unavailable';
  }catch{return 'unavailable';}
}

function checkerForPass(leanHome){
  const cache={};
  return ({evidence})=>{
    const tools={node:process.versions.node,openssl:process.versions.openssl};
    if(evidence?.paths)tools.git=cache.git??=gitVersion();
    if(leanHome&&typeof evidence?.replay==='string'&&evidence.replay.length<=1500){
      if(/^\s*(?:bits|count) /m.test(evidence.replay))tools.lean=cache.lean??=crossCheckVersion('lean',leanHome);
      if(/^\s*(?:sha256|sha3-256|shake128|shake256) /m.test(evidence.replay))tools.python=cache.python??=crossCheckVersion('python',leanHome);
    }
    return {build,tools};
  };
}

function publicChecker(value){
  if(typeof value?.build!=='string'||!digest.test(value.build))throw Error('Invalid build');
  const tools={};
  for(const name of ['node','openssl','git','lean','python']){
    const version=value.tools?.[name];
    const optional=name!=='node'&&name!=='openssl';
    if(optional&&version===undefined)continue;
    const pattern=name==='lean'?/^\d+\.\d+\.\d+(?:-rc\d+)?\+[a-f0-9]{40}$/:/^\d+\.\d+\.\d+(?:\+quic)?$/;
    const missing=optional&&version==='unavailable';
    if(typeof version!=='string'||version.length>64||(!missing&&!pattern.test(version)))
      throw Error('Invalid tool version');
    tools[name]=version;
  }
  return {build:value.build,tools};
}

function valid(report) {
  return report&&!report.withheld&&typeof report.id==='string'&&/^[\w-]{1,80}$/.test(report.id)&&
    typeof report.revision==='string'&&sha.test(report.revision)&&
    (report.sourceRevision===undefined||(typeof report.sourceRevision==='string'&&
      sha.test(report.sourceRevision)&&!/^0+$/.test(report.sourceRevision)));
}
function identity(report) {
  const {id,project,taskId,revision,sourceRevision=revision,evidence}=report;
  const fields=[id,project,taskId,revision,evidence?.paths??''];
  if(evidence?.replay)fields.push('replay-v1',evidence.replay);
  // Keep the original digest for reports checked at the catalog revision.
  if(sourceRevision!==revision)fields.push('source-v1',sourceRevision);
  const reportDigest=createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  return {id,revision,sourceRevision,reportDigest};
}
// Only expose a bounded allowlist after retrieving a current public result.
// Missing, stale, withdrawn and malformed files are invisible to readers.
export function receiptFor(directory,report) {
  if(!directory||!valid(report))return null;
  return publicRecord(readJson(join(directory,report.id+'.json'),8192),report);
}
function readJson(path,bytes){
  try {
    const info=lstatSync(path);
    if(!info.isFile()||info.size>bytes)return null;
    return JSON.parse(readFileSync(path,'utf8'));
  }catch{return null;}
}
function publicRecord(saved,report){
  if(!saved)return null;
  try {
    const key=identity(report);
    if(saved.id!==key.id||saved.revision!==key.revision||saved.reportDigest!==key.reportDigest||
      (saved.sourceRevision??saved.revision)!==key.sourceRevision||
      !statuses.includes(saved.status)||!Array.isArray(saved.checks)||saved.checks.length>10)return null;
    const checks=saved.checks.map(({line,status,sha256,bytes},index)=>{
      if(line!==index+1||!statuses.includes(status)||status==='uncited')throw Error('Invalid receipt');
      if(sha256===undefined&&status!=='matched')return {line,status};
      if(typeof sha256!=='string'||!digest.test(sha256)||!Number.isSafeInteger(bytes)||bytes<0||bytes>limit)throw Error('Invalid digest');
      return {line,status,sha256,bytes};
    });
    if(overall(checks)!==saved.status)return null;
    const record={...key,status:saved.status,checks};
    if(report.evidence?.replay)record.replay=publicReplay(saved.replay,report.evidence.replay);
    if(saved.checker!==undefined)record.checker=publicChecker(saved.checker);
    if(saved.comparison!==undefined){
      const {previousBuild,outcome}=saved.comparison;
      if(!record.checker||typeof previousBuild!=='string'||!(previousBuild==='legacy'||digest.test(previousBuild))||
        !['changed','unchanged','inconclusive'].includes(outcome))return null;
      record.comparison={previousBuild,outcome};
    }
    return record;
  } catch {return null;}
}

// The inclusion of replay data never changes the meaning of citation status.
// A failed or unavailable fixture can coexist with correctly cited sources.
function publicReplay(value,input) {
  if(value?.status==='unavailable')return {status:'unavailable',checks:[]};
  const lines=input.trim().split(/\r?\n/);
  if(!Array.isArray(value?.checks)||value.checks.length!==lines.length||lines.length>8)throw Error('Invalid fixtures');
  const checks=value.checks.map(({type,cases,status,differences},index)=>{
    if(!['bits','count','sha256','sha3-256','shake128','shake256'].includes(type)||
       !lines[index].trim().startsWith(type+' ')||!['matched','mismatch'].includes(status))throw Error('Invalid fixture');
    if(type!=='bits'){
      if(cases!==1)throw Error('Invalid vector');
      return {type,cases,status};
    }
    if(!Number.isInteger(cases)||cases<1||cases>256||(cases&(cases-1))||
      !Number.isInteger(differences)||differences<0||differences>cases||(differences===0)!==(status==='matched'))
      throw Error('Invalid truth table');
    return {type,cases,status,differences};
  });
  if(overall(checks)!==value.status)throw Error('Invalid replay outcome');
  const receipt={status:value.status,checks};
  if(['confirmed','unverified'].includes(value.crossCheck))receipt.crossCheck=value.crossCheck;
  return receipt;
}
function runReplay(input) {
  if(typeof input!=='string'||input.length>1500)return {status:'unavailable',checks:[]};
  try {
    const output=execFileSync(process.execPath,['--permission','--allow-fs-read='+replayWorker,'--no-addons',
      '--max-old-space-size=32','--disallow-code-generation-from-strings',replayWorker],
      {...options,input,maxBuffer:2048});
    const checks=JSON.parse(output.toString());
    return publicReplay({status:overall(checks),checks},input);
  } catch {return {status:'unavailable',checks:[]};}
}
function check(reference,project,mirrors) {
  const parts=/^(?:([\w.-]+\/[\w.-]+)::)?([\w./-]{1,320})(?::L?([1-9]\d{0,6})(?:-L?([1-9]\d{0,6}))?)?(?: sha256=([a-f0-9]{64}))?$/.exec(reference);
  if(!parts)return {status:'mismatch'};
  const [,repo,path,from='',to=from,expected='']=parts;
  const pin=repo?[project,...project.sources??[]].find(s=>s.repository===repo):project;
  if(!pin||!sha.test(pin.revision)||!/^[-\w.]+\/[-\w.]+$/.test(pin.repository)||
    [...pin.repository.split('/'),...path.split('/')].some(x=>!x||x==='.'||x==='..'||x==='.git')||
    Number(from)>Number(to))return {status:'mismatch'};
  try {
    const base=resolve(realpathSync(mirrors),pin.repository+'.git');
    if(realpathSync(base)!==base)return {status:'unavailable'};
    const git=(...args)=>execFileSync('git',['--no-replace-objects','--git-dir='+base,'-c','core.hooksPath=/dev/null',
      '-c','protocol.allow=never',...args],options);
    const entry=git('ls-tree','-lz',pin.revision,'--',path).toString();
    const row=/^100(?:644|755) blob ([a-f0-9]{40}) +(\d+)\t([^\0]+)\0$/.exec(entry);
    if(!row||row[3]!==path)return {status:'mismatch'};
    if(Number(row[2])>limit)return {status:'unavailable'};
    const input=git('cat-file','blob',row[1]);
    const output=execFileSync(process.execPath,['--permission','--allow-fs-read='+worker,'--no-addons',
      '--max-old-space-size=32','--disallow-code-generation-from-strings',worker,row[1],from,to,expected],
      {...options,input,maxBuffer:1024});
    return JSON.parse(output.toString());
  } catch {return {status:'unavailable'};}
}
function overall(checks) {
  if(!checks.length)return 'uncited';
  return ['mismatch','unavailable','uncited'].find(state=>checks.some(c=>c.status===state))||'matched';
}
export function reproduce(report,projects,mirrors,leanHome) {
  if(!valid(report))throw Error('Expected a public report');
  return run(report,projects,mirrors,leanHome,checkerForPass(leanHome)(report));
}
function run(report,projects,mirrors,leanHome,checker) {
  // Match the task edition first. Only the primary repository follows the
  // source commit frozen at assignment time. Secondary pins stay fixed.
  const edition=projects.find(p=>p.id===report.project&&p.revision===report.revision);
  const project=edition&&{...edition,revision:report.sourceRevision??edition.revision};
  const refs=(report.evidence?.paths||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const checks=refs.length>10?[{line:1,status:'unavailable'}]:refs.map((ref,i)=>({
    line:i+1,...(project&&checker.tools.git!=='unavailable'?check(ref,project,mirrors):{status:'unavailable'})
  }));
  const record={...identity(report),checker,status:overall(checks),checks};
  if(report.evidence?.replay)record.replay=runReplay(report.evidence.replay);
  if(leanHome&&record.replay?.checks.length)
    record.replay.crossCheck=[checker.tools.lean,checker.tools.python].includes('unavailable')
      ?'unverified':crossCheck(report.evidence.replay,record.replay.checks,leanHome);
  return record;
}

function incomplete(record){
  return record.checks.some(c=>c.status==='unavailable')||record.replay?.status==='unavailable'||
    record.replay?.crossCheck==='unverified'||Object.values(record.checker?.tools??{}).includes('unavailable');
}

// Archive only normalized receipts for identical inputs. The API reads only
// the current file. Write the private history first so a crash cannot erase
// the previous result, and deduplicate on retry after an interrupted write.
function compare(directory,result,record,cached) {
  if(!cached)return;
  const changed=!isDeepStrictEqual(record.checker,cached.checker);
  if(!changed&&!cached.comparison)return;
  const path=join(directory,record.id+'.history');
  const saved=readJson(path,8*8192);
  const history=Array.isArray(saved)?saved.slice(-8).map(r=>publicRecord(r,result)).filter(Boolean):[];
  if(changed&&!isDeepStrictEqual(history.at(-1),cached)){
    history.push(cached);
    atomic(path,JSON.stringify(history.slice(-8))+'\n');
  }
  const previous=history.at(-1);
  if(!previous)return;
  const same=isDeepStrictEqual(previous.checks,record.checks)&&isDeepStrictEqual(previous.replay?.checks,record.replay?.checks);
  const outcome=incomplete(previous)||incomplete(record)?'inconclusive':same?'unchanged':'changed';
  record.comparison={previousBuild:previous.checker?.build??'legacy',outcome};
}
// The public metrics endpoint reads this one small file. Use only the first
// page, so rotating older pages or shifting offsets cannot double count a run.
function summarize(directory,sample,projects,observedAt){
  const seen=new Set(),rows=new Map();
  for(const result of sample){
    if(!valid(result)||seen.has(result.id)||!(result.evidence?.paths||result.evidence?.replay))continue;
    const project=projects.find(p=>p.id===result.project&&p.revision===result.revision);
    if(!project)continue;
    seen.add(result.id);
    const row=rows.get(project.id)??{project:project.id,revision:project.revision,
      sampled:0,receipts:0,unchanged:0,changed:0,inconclusive:0};
    row.sampled++;
    const receipt=receiptFor(directory,result);
    if(receipt?.checker?.build===build){
      row.receipts++;
      if(receipt.comparison)row[receipt.comparison.outcome]++;
    }
    rows.set(project.id,row);
  }
  atomic(join(directory,'.comparisons.json'),JSON.stringify({observedAt,rows:[...rows.values()]})+'\n');
}

export async function collect({directory,mirrors,projects,origin,leanHome,read=endpoint(origin)}) {
  if(!directory||!mirrors)throw Error('Set EVIDENCE_DIR and SOURCE_MIRRORS');
  mkdirSync(directory,{recursive:true,mode:0o700});
  const totals={matched:0,mismatch:0,unavailable:0,uncited:0};
  const pending=[],retry=[];
  const observedAt=Date.now();
  let sample=[];
  const checkerFor=checkerForPass(leanHome);
  const seen=new Set();
  // Always scan the newest page first. Rotate through older pages so a
  // checker upgrade eventually reaches reports outside the first 1,000.
  const cursorPath=join(directory,'.recheck-offset');
  const saved=readJson(cursorPath,24);
  let next=Number.isSafeInteger(saved)&&saved>=100&&saved<=1e9&&saved%100===0?saved:100;
  for(let page=0;page<10&&pending.length<25;page++){
    const offset=page?next:0;
    const {items,total}=await read('/api/v1/results?limit=100&offset='+offset);
    if(!page)sample=items.slice(0,100);
    for(const result of items) {
      if(!valid(result)||!projects.some(p=>p.id===result.project&&p.revision===result.revision))continue;
      if(seen.has(result.id))continue;
      seen.add(result.id);
      const cached=receiptFor(directory,result);
      const checker=checkerFor(result);
      const entry={result,cached,checker};
      if(!cached||!isDeepStrictEqual(checker,cached.checker))pending.push(entry);
      else if(incomplete(cached))retry.push({...entry,last:lstatSync(join(directory,result.id+'.json')).mtimeMs});
      if(pending.length===25)break;
    }
    if(pending.length===25)break; // Resume on the same page after draining a partial batch.
    if(offset+items.length>=total||items.length===0){next=100;break;}
    if(page)next=offset+100;
    else if(next>=total)next=100;
  }
  // Unavailable citations retry oldest first, behind all newly seen evidence.
  pending.push(...retry.sort((a,b)=>a.last-b.last).slice(0,25-pending.length));
  for(const {result,cached,checker} of pending) {
    const record=run(result,projects,mirrors,leanHome,checker);
    compare(directory,result,record,cached);
    atomic(join(directory,record.id+'.json'),JSON.stringify(record)+'\n');
    totals[record.status]++;
  }
  if((saved!==null||next>100)&&saved!==next)atomic(cursorPath,JSON.stringify(next)+'\n');
  summarize(directory,sample,projects,observedAt);
  return totals;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {CATALOG_PATH,SOURCE_MIRRORS,EVIDENCE_DIR,PUBLIC_ORIGIN,REPLAY_LEAN_HOME}=process.env;
  const projects=loadCatalog(CATALOG_PATH);
  const file=process.argv[2];
  if(file) {
    const report=JSON.parse(readFileSync(file,'utf8'));
    console.log(JSON.stringify(reproduce(report,projects,SOURCE_MIRRORS,REPLAY_LEAN_HOME)));
  } else console.log(JSON.stringify(await collect({directory:EVIDENCE_DIR,mirrors:SOURCE_MIRRORS,projects,leanHome:REPLAY_LEAN_HOME,origin:PUBLIC_ORIGIN})));
}

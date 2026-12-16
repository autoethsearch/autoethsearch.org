import {crossCheck} from './cross-check.mjs';
// Offline verification of public citations. No checkout, filters, builds,
// source execution, tool installation, user-selected remotes or shell.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,realpathSync,lstatSync,mkdirSync} from 'node:fs';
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

function valid(report) {
  return report&&!report.withheld&&typeof report.id==='string'&&typeof report.revision==='string'&&/^[\w-]{1,80}$/.test(report.id)&&sha.test(report.revision);
}
function identity(report) {
  const {id,project,taskId,revision,evidence}=report;
  const fields=[id,project,taskId,revision,evidence?.paths??''];
  if(evidence?.replay)fields.push('replay-v1',evidence.replay);
  const reportDigest=createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  return {id,revision,reportDigest};
}
// Only expose a bounded allowlist after retrieving a current public result.
// Missing, stale, withdrawn and malformed files are invisible to readers.
export function receiptFor(directory,report) {
  if(!directory||!valid(report))return null;
  try {
    const path=join(directory,report.id+'.json');
    const info=lstatSync(path);
    if(!info.isFile()||info.size>8192)return null;
    const saved=JSON.parse(readFileSync(path,'utf8'));
    const key=identity(report);
    if(saved.id!==key.id||saved.revision!==key.revision||saved.reportDigest!==key.reportDigest||
      !statuses.includes(saved.status)||!Array.isArray(saved.checks)||saved.checks.length>10)return null;
    const checks=saved.checks.map(({line,status,sha256,bytes},index)=>{
      if(line!==index+1||!statuses.includes(status)||status==='uncited')throw Error('Invalid receipt');
      if(sha256===undefined&&status!=='matched')return {line,status};
      if(!digest.test(sha256)||!Number.isSafeInteger(bytes)||bytes<0||bytes>limit)throw Error('Invalid digest');
      return {line,status,sha256,bytes};
    });
    if(overall(checks)!==saved.status)return null;
    const record={...key,status:saved.status,checks};
    if(report.evidence?.replay)record.replay=publicReplay(saved.replay,report.evidence.replay);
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
  const project=projects.find(p=>p.id===report.project&&p.revision===report.revision);
  const refs=(report.evidence?.paths||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const checks=refs.length>10?[{line:1,status:'unavailable'}]:refs.map((ref,i)=>({
    line:i+1,...(project?check(ref,project,mirrors):{status:'unavailable'})
  }));
  const record={...identity(report),status:overall(checks),checks};
  if(report.evidence?.replay)record.replay=runReplay(report.evidence.replay);
  if(leanHome&&record.replay?.checks.length)
    record.replay.crossCheck=crossCheck(report.evidence.replay,record.replay.checks,leanHome);
  return record;
}
export async function collect({directory,mirrors,projects,origin,leanHome,read=endpoint(origin)}) {
  if(!directory||!mirrors)throw Error('Set EVIDENCE_DIR and SOURCE_MIRRORS');
  mkdirSync(directory,{recursive:true,mode:0o700});
  const totals={matched:0,mismatch:0,unavailable:0,uncited:0};
  const pending=[],retry=[];
  const seen=new Set();
  // Bound each pass even if the public queue grows during collection.
  for(let offset=0;offset<1000&&pending.length<25;offset+=100){
    const {items,total}=await read('/api/v1/results?limit=100&offset='+offset);
    for(const result of items) {
      if(!valid(result)||!projects.some(p=>p.id===result.project&&p.revision===result.revision))continue;
      if(seen.has(result.id))continue;
      seen.add(result.id);
      const cached=receiptFor(directory,result);
      if(cached&&cached.status!=='unavailable'&&cached.replay?.status!=='unavailable'&&
        (!leanHome||!cached.replay||cached.replay.crossCheck==='confirmed'))continue;
      if(cached)retry.push({result,last:lstatSync(join(directory,result.id+'.json')).mtimeMs});
      else pending.push(result);
      if(pending.length===25)break;
    }
    if(offset+items.length>=total||items.length===0)break;
  }
  // Unavailable citations retry oldest first, behind all newly seen evidence.
  for(const {result} of retry.sort((a,b)=>a.last-b.last).slice(0,25-pending.length))pending.push(result);
  for(const result of pending) {
    const record=reproduce(result,projects,mirrors,leanHome);
    atomic(join(directory,record.id+'.json'),JSON.stringify(record)+'\n');
    totals[record.status]++;
  }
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

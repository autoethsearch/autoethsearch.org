// Translate a closed, bounded grammar into independent checks. No report
// text, file paths, option names or executable code are passed through.
import {execFileSync} from 'node:child_process';
import {isAbsolute} from 'node:path';
import {parseReplay} from '../replay.mjs';

function term(n){
  if(n.integer!==undefined) return '('+BigInt(n.integer)+' : Int)';
  if(!n.left) return n.op==='1'?'true':n.op==='0'?'false':n.op;
  const left=term(n.left);
  if(n.op==='!')return '(!'+left+')';
  const right=term(n.right);
  if(n.op==='^')return '(Bool.xor '+left+' '+right+')';
  const op={'&':'&&','|':'||','+':'+','-':'-','*':'*'}[n.op];
  return '('+left+' '+op+' '+right+')';
}

export function statements(input,checks) {
  const fixtures=parseReplay(input);
  if(!fixtures.length||fixtures.length!==checks.length)throw Error('Missing fixture');
  const lean=[],vectors=[];
  fixtures.forEach((f,i)=>{
    const c=checks[i];
    if(f.type!==c.type||!['matched','mismatch'].includes(c.status))throw Error('Unbound result');
    if(f.hex!==undefined){
      vectors.push([f.type,f.hex,f.expected,c.status==='matched']);
    }else{
      const names=f.variables.join(' ');
      const prefix=names?'∀ ('+names+' : Bool), ':'';
      const proposition=prefix+term(f.left)+' = '+term(f.right);
      lean.push('example : '+(c.status==='matched'?'':'¬ ')+'('+proposition+') := by decide +kernel');
    }
  });
  return {lean,vectors};
}

const python=`import sys,json,_sha3
try:
    from _sha2 import sha256
except ImportError:
    from _sha256 import sha256
hashes={"sha256":sha256,"sha3-256":_sha3.sha3_256,"shake128":_sha3.shake_128,"shake256":_sha3.shake_256}
for name,source,expected,matched in json.load(sys.stdin):
    h=hashes[name](bytes.fromhex(source))
    actual=h.hexdigest(len(expected)//2) if name.startswith("shake") else h.hexdigest()
    if (actual==expected)!=matched:
        sys.exit(1)
`;

function isolated(args,input,version=false) {
  // Kill the entire sandbox on parent death. Only the toolchain and system
  // libraries are readable. The working directory and network are private.
  return execFileSync('/usr/bin/prlimit',['--cpu=6','--core=0','--nofile=64','--fsize=0',
    '/usr/bin/bwrap','--unshare-all','--new-session','--die-with-parent','--clearenv',
    '--ro-bind','/usr/lib','/usr/lib','--symlink','usr/lib','/lib',
    '--ro-bind','/usr/lib64','/usr/lib64','--symlink','usr/lib64','/lib64',
    '--proc','/proc','--dev','/dev','--tmpfs','/tmp','--chdir','/tmp',...args],{
    env:{},cwd:'/',input,timeout:8500,killSignal:'SIGKILL',maxBuffer:1024,stdio:['pipe',version?'pipe':'ignore','ignore']
  });
}

// Probe fixed commands inside the same isolation as the actual checks.
// Do not persist host paths, architecture, diagnostics or arbitrary stdout.
const leanArgs=home=>['--ro-bind',home,'/lean','/lean/bin/lean'];
const pythonArgs=['--ro-bind','/usr/bin/python3','/usr/bin/python3','/usr/bin/python3','-IS'];
export function crossCheckVersion(tool,home) {
  try {
    if(!isAbsolute(home)||home==='/')return 'unavailable';
    if(tool==='lean'){
      const output=isolated([...leanArgs(home),'--version'],'',true).toString();
      const match=/^Lean \(version (\d+\.\d+\.\d+(?:-rc\d+)?), [^,]+, commit ([a-f0-9]{40}),/.exec(output);
      if(match)return match[1]+'+'+match[2];
    }else if(tool==='python'){
      const output=isolated([...pythonArgs,'-V'],'',true).toString();
      return /^Python (\d+\.\d+\.\d+)$/.exec(output.trim())?.[1]??'unavailable';
    }
  }catch{}
  return 'unavailable';
}

export function crossCheck(input,checks,home) {
  try {
    if(!isAbsolute(home)||home==='/')return 'unverified';
    const {lean,vectors}=statements(input,checks);
    if(lean.length)isolated([...leanArgs(home),'-j1','-M512','--stdin'],lean.join('\n')+'\n');
    if(vectors.length)isolated([...pythonArgs,'-c',python],JSON.stringify(vectors));
    return 'confirmed';
  }catch{return 'unverified';}
}

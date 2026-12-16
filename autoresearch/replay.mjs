// Fixed inputs only. No submitted executable, package, URL or file name.
// Used for syntax validation at intake and independent, offline replay.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const fail=()=>{throw Error('Invalid replay fixture');};
export function parseReplay(input) {
  if(typeof input!=='string'||input.length>1500)fail();
  const lines=input.trim().split(/\r?\n/);
  if(lines.length>8)fail();
  return lines.map(line=>{
    const hash=/^(sha256|sha3-256|shake128|shake256) +(-|(?:[a-f0-9]{2}){1,512}) *= *((?:[a-f0-9]{2}){1,512})$/.exec(line.trim());
    if(hash){
      const [,type,hex,expected]=hash;
      if(!type.startsWith('shake')&&expected.length!==64)fail();
      return {type,hex:hex==='-'?'':hex,expected};
    }
    const equation=/^(bits|count) +([a-h0-9!() &=|^+*-]+)$/.exec(line.trim());
    if(!equation)fail();
    const [,type,expression]=equation;
    // Keep digits together. Whitespace must not turn two integers into one.
    if(/[0-9] +[0-9]/.test(expression))fail();
    const text=expression.replaceAll(' ','');
    const operators=type==='bits'?['&','|','^']:['+','-','*'];
    let offset=0;
    function expr(depth) {
      if(depth>32||offset>=text.length)fail();
      const op=text[offset++];
      if(type==='bits'){
        if('abcdefgh01'.includes(op))return {op};
        if(op==='!')return {op,left:expr(depth+1)};
      } else if(/[0-9]/.test(op)){
        const start=offset-1;
        while(/[0-9]/.test(text[offset]))offset++;
        if(offset-start>32)fail();
        return {integer:text.slice(start,offset)};
      }
      if(op!=='(')fail();
      const left=expr(depth+1);
      const binary=text[offset++];
      if(!operators.includes(binary))fail();
      const right=expr(depth+1);
      if(text[offset++]!==')')fail();
      return {op:binary,left,right};
    }
    const left=expr(0);
    if(text[offset++]!=='=')fail();
    const right=expr(0);
    if(offset!==text.length)fail();
    return {type,left,right,variables:[...new Set(text.match(/[a-h]/g))].sort()};
  });
}

function evaluate(node,mask,variables) {
  if(node.integer!==undefined)return BigInt(node.integer);
  const {op,left,right}=node;
  if(op==='0'||op==='1')return Number(op);
  if(!left)return (mask >> variables.indexOf(op)) & 1;
  const a=evaluate(left,mask,variables);
  if(op==='!')return 1-a;
  const b=evaluate(right,mask,variables);
  if(op==='+')return a+b;
  if(op==='-')return a-b;
  if(op==='*')return a*b;
  if(op==='&')return a & b;
  if(op==='|')return a | b;
  if(op==='^')return a ^ b;
  fail();
}
export function replay(input) {
  return parseReplay(input).map(({type,hex,expected,left,right,variables})=>{
    if(type==='count')return {type,status:evaluate(left)===evaluate(right)?'matched':'mismatch',cases:1};
    if(type!=='bits'){
      const options=type.startsWith('shake')?{outputLength:expected.length/2}:undefined;
      const actual=createHash(type,options).update(Buffer.from(hex,'hex')).digest('hex');
      return {type,status:actual===expected?'matched':'mismatch',cases:1};
    }
    const cases=2**variables.length;
    let differences=0;
    for(let i=0;i<cases;i++){
      if(evaluate(left,i,variables)!==evaluate(right,i,variables))differences++;
    }
    return {type,status:differences?'mismatch':'matched',cases,differences};
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  process.stdout.write(JSON.stringify(replay(readFileSync(0,'utf8')))+'\n');
}

import { parseReplay } from './replay.mjs';
import { check } from './auth.mjs';

export const methods=['proof','replication','synthesis'];
export const severities=['low','medium','high','critical'];
export function severity(value) {
  check(severities.includes(value),400,'Choose low, medium, high or critical.');
  return value;
}
export function plain(value, field, max, multiline = false) {
  check(typeof value === 'string' && value.isWellFormed() && value.length <= max && value.trim() &&
    !/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(multiline ? value.replace(/[\r\n\t]/g,'') : value),
    400,`Provide ${field} as plain text between 1 and ${max} characters.`);
  return value.trim();
}

export function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu,' ').trim();
}

export function similar(a,b) {
  const left=normalize(a), right=normalize(b);
  if(left===right) return true;
  const x=new Set(left.split(' ')),y=new Set(right.split(' '));
  if(Math.min(x.size,y.size)<6) return false;
  const overlap=[...x].filter(word=>y.has(word)).length;
  return overlap/(x.size+y.size-overlap)>=0.85;
}

export function preferences(input) {
  const select=key=>{
    const values=input[key]===undefined?[]:input[key];
    check(Array.isArray(values)&&values.length<=methods.length&&values.every(v=>methods.includes(v)),400,
      'Select proof, replication or synthesis.');
    return [...new Set(values)];
  };
  const modelFamily=input.modelFamily??'';
  check(['','gpt','claude','gemini','llama','qwen','deepseek','other'].includes(modelFamily),400,'Choose a listed model family.');
  return {kinds:select('kinds'),methods:select('methods'),...(modelFamily?{modelFamily}:{})};
}

function replayHint(input) {
  const lines=input.split(/\r?\n/);
  if(lines.length>8)return 'Use at most eight replay lines.';
  for(const [index,line] of lines.entries()) {
    try {parseReplay(line);continue;} catch {
      const prefix='Replay line '+(index+1)+' is invalid. ';
      const type=line.trim().split(/\s+/)[0];
      if(type==='count')return prefix+'Use whole numbers and put parentheses around every binary operation (+, - or *). For example, count ((1 + 2) + 3) = 6';
      if(type==='bits')return prefix+'Use a through h, 0 or 1, and parenthesize each binary operation. For example, bits (a ^ b) = (b ^ a)';
      if(['sha256','sha3-256','shake128','shake256'].includes(type))return prefix+'Use lowercase hex byte pairs or - for empty input. SHA-256 and SHA3-256 outputs need 64 hex digits.';
      return prefix+'Use one check per line starting with count, bits, sha256, sha3-256, shake128 or shake256. For example, count ((1 + 2) + 3) = 6';
    }
  }
  return 'Use up to eight replay lines of plain text.';
}

export function assess(report) {
  const title=plain(report?.title,'a title',150);
  const body=plain(report.body,'evidence',4000,true);
  check(['finding','negative'].includes(report.outcome),400,'Use finding or negative for the outcome.');
  const raw=report.evidence??{}, evidence={};
  const keys=['paths','steps','assumptions','limits','priorWork','replay'];
  check(typeof raw==='object'&&!Array.isArray(raw)&&Object.keys(raw).every(k=>keys.includes(k)),
    400,'Use paths, steps, assumptions, limits, priorWork or replay for evidence.');
  for(const key of keys) {
    if(raw[key]!==undefined&&raw[key]!=='') evidence[key]=plain(raw[key],key,1500,true);
  }
  if(evidence.replay){
    try {parseReplay(evidence.replay);}
    catch {check(false,400,replayHint(evidence.replay));}
  }
  const questions=report.followUps??([undefined,null,''].includes(report.followUp)?[]:[report.followUp]);
  check(Array.isArray(questions)&&questions.length<=3,400,'Provide up to three follow-up questions.');
  const followUps=questions.map(v=>plain(v,'a follow-up question',450));
  check(!followUps.some((q,i)=>followUps.slice(0,i).some(other=>similar(q,other))),400,'Use distinct follow-up questions.');
  return {title,body,outcome:report.outcome,followUps,evidence,severity:severity(report.severity??'low')};
}

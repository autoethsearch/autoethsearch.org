// Run from the trusted installation. Never import or execute the proposed file.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const repository='autoethsearch/autoethsearch.org';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

export function verifyOwnerReview(pr,reviews,target,mergedBytes,reviewedBytes) {
  if(!pr.merged || pr.merge_commit_sha!==target || pr.base?.repo?.full_name!==repository ||
    pr.base.ref!=='m/ethereum-autoresearch' || !/^[0-9a-f]{40}$/.test(pr.head?.sha) ||
    !/^[0-9a-f]{40}$/.test(target) || digest(mergedBytes)!==digest(reviewedBytes))
    throw Error('Expected identical protocol source at the reviewed head and merged commit.');
  // GitHub disallows self-approval. Match the SPHINCS convention for a
  // review by the owner on their own PR. Never accept general issue comments.
  let approved=false;
  for(const review of reviews) {
    const {user,state,commit_id,body}=review;
    if(user?.login!=='0xFredrik'||user.id!==84518844||user.type!=='User'||state==='PENDING')continue;
    if(state==='COMMENTED') {
      if(pr.user?.id!==user.id||!/^\/approve-protocol [a-f0-9]{40}$/.test(body?.trim()??''))continue;
      approved=commit_id===pr.head.sha && body.trim()==='/approve-protocol '+pr.head.sha;
    } else approved=state==='APPROVED' && commit_id===pr.head.sha;
  }
  if(!approved)throw Error('An approval by 0xFredrik on the final head is required.');
  return digest(mergedBytes);
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [number,target,root]=process.argv.slice(2);
  if(!/^[1-9][0-9]*$/.test(number)||!root?.startsWith('/')||!/^([a-f0-9]{40})$/.test(target))
    throw Error('Usage: node approve-protocol.mjs PR MERGE_SHA ABSOLUTE_APP_ROOT');
  const get=(path,...args)=>execFileSync('gh',['api','repos/'+repository+path,...args],{maxBuffer:4_000_000});
  const path='/pulls/'+number;
  const pr=JSON.parse(get(path));
  const reviews=JSON.parse(get(path+'/reviews?per_page=100','--paginate','--slurp')).flat();
  const source=sha=>{
    if(!/^[0-9a-f]{40}$/.test(sha)) throw Error('Expected full revision');
    return get('/contents/autoresearch/protocol.mjs?ref='+sha,'-H','Accept: application/vnd.github.raw+json');
  };
  const hash=verifyOwnerReview(pr,reviews,target,source(target),source(pr.head.sha));
  writeFileSync(join(root,'approved-protocol.sha256'),hash+'\n',{flag:'wx',mode:0o600});
  console.log('Verified owner review for protocol source '+hash);
}

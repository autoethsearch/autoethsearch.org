// Run from the trusted installation. Never import or execute the proposed file.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const repository='ethfleet/sphincs.review';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

export function verifyOwnerReview(pr,reviews,target,mergedBytes,reviewedBytes) {
  if(!pr.merged || pr.merge_commit_sha!==target || pr.base?.repo?.full_name!==repository ||
    pr.base.ref!=='m/ethereum-autoresearch' || !/^[0-9a-f]{40}$/.test(pr.head?.sha) ||
    !/^[0-9a-f]{40}$/.test(target) || digest(mergedBytes)!==digest(reviewedBytes))
    throw Error('Expected identical protocol source at the reviewed head and merged commit.');
  const latest=reviews.filter(r=>r.user?.login==='0xFredrik' && r.user.id===84518844 &&
    r.user.type==='User' && ['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(r.state)).at(-1);
  if(latest?.state!=='APPROVED' || latest.commit_id!==pr.head.sha) throw Error('An approval by 0xFredrik on the final head is required.');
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

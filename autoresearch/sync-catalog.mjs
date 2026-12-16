// Run separately from the web server with an empty HOME, no credentials,
// a bare public Git mirror and the known release SHA. Never check out a PR.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkProjects } from './check-projects.mjs';
import { loadCatalog } from './validate.mjs';

const repository='autoethsearch/autoethsearch.org';
const branch='m/ethereum-autoresearch';
const sha=/^[a-f0-9]{40}$/;
async function github(path) {
  const response=await fetch('https://api.github.com/repos/'+repository+path,{
    headers:{Accept:'application/vnd.github+json','User-Agent':'ethereum-autoresearch-preview'},
    redirect:'error',signal:AbortSignal.timeout(15000)
  });
  if(!response.ok || response.headers.get('link')?.includes('rel="next"')) throw new Error('Review history unavailable or incomplete.');
  return response.json();
}
export async function approved(commit, get=github) {
  if(!sha.test(commit)) return false;
  const pulls=await get('/commits/'+commit+'/pulls?per_page=100');
  const pr=pulls.find(p=>p.merged_at && p.merge_commit_sha===commit &&
    p.base.repo.full_name.toLowerCase()===repository && p.base.ref===branch);
  if(!pr || !sha.test(pr.head.sha)) return false;
  const reviews=await get('/pulls/'+pr.number+'/reviews?per_page=100');
  const decisions=new Map();
  for(const review of reviews) {
    if(review.user.id===pr.user.id || !['OWNER','MEMBER','COLLABORATOR'].includes(review.author_association)) continue;
    if(['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(review.state)) decisions.set(review.user.id,review);
  }
  return [...decisions.values()].some(r=>r.state==='APPROVED'&&r.commit_id===pr.head.sha);
}
export async function sync(mirror,state,release,{get,request}={}) {
  const git=(...args)=>execFileSync('git',args,{cwd:mirror,encoding:'utf8',timeout:45000,maxBuffer:8*1024*1024}).trim();
  const marker=join(state,'current');
  const current=existsSync(marker)?readFileSync(marker,'utf8').trim():release;
  const target=git('rev-parse','FETCH_HEAD');
  if(!sha.test(current)||!sha.test(target)) throw new Error('Expected full commit IDs.');
  if(current===target) return false;
  // Check each merge separately. Direct pushes and code changes require a fresh release.
  const path=git('rev-list','--first-parent','--reverse',current+'..'+target).split('\n');
  if(path.length>20) throw new Error('Too many updates. Review a new release.');
  let previous=current;
  for(const commit of path) {
    if(!sha.test(commit)||git('rev-parse',commit+'^1')!==previous || !await approved(commit,get))
      throw new Error('Waiting for an approved, merged catalog PR on top of the release.');
    const changes=await checkProjects(previous,commit,{cwd:mirror,request});
    if(!changes.length) throw new Error('Non-catalog change requires a release.');
    previous=commit;
  }
  const folder=join(state,target);
  mkdirSync(folder,{recursive:true});
  // checkProjects already validated every file, including its type and size.
  const names=git('ls-tree','--name-only',target+':autoresearch/projects').split('\n');
  for(const name of names) {
    if(!/^[a-z0-9-]+\.json$/.test(name)) throw new Error('Unexpected catalog filename.');
    writeFileSync(join(folder,name),git('cat-file','blob',target+':autoresearch/projects/'+name)+'\n');
  }
  loadCatalog(folder);
  writeFileSync(marker+'.tmp',target);
  renameSync(marker+'.tmp',marker);
  return true;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [mirror,state,release]=process.argv.slice(2);
  if(await sync(mirror,state,release)) console.log('Updated catalog.');
}

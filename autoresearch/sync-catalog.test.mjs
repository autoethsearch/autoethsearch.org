import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approved, sync } from './sync-catalog.mjs';
import { loadCatalog } from './validate.mjs';

const head='f'.repeat(40);
const decision={state:'APPROVED',commit_id:head,user:{id:5},author_association:'MEMBER'};
const fake=(commit,reviews=[decision],ref='main')=>async path=>path.includes('/commits/') ? [{
  user:{id:1},number:7,merged_at:'2026-01-01',merge_commit_sha:commit,head:{sha:head},
  base:{repo:{full_name:'autoethsearch/autoethsearch.org'},ref}
}]:reviews;
test('preview requires an independent approval on the merged PR head',async()=>{
  for(const reviews of [[],[{...decision,user:{id:1}}],[{...decision,commit_id:'d'.repeat(40)}],
    [{...decision,author_association:'NONE'}],[decision,{...decision,state:'DISMISSED'}]]) {
    assert.equal(await approved(head,fake(head,reviews)),false);
  }
  assert.equal(await approved(head,fake(head)),true);
  assert.equal(await approved(head,fake(head,[decision],'other')),false);
});
test('sync only publishes validated catalog snapshots and holds the last good release',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'ar-sync-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@example.com','-c','commit.gpgsign=false',...args],{cwd:dir,encoding:'utf8'}).trim();
  git('init','-q');
  const catalog=join(dir,'autoresearch/projects');
  mkdirSync(catalog,{recursive:true});
  const project=loadCatalog()[0];
  const add=()=>{
    writeFileSync(join(catalog,project.id+'.json'),JSON.stringify(project));
    git('add','autoresearch');
    git('commit','-qm','catalog');
    const commit=git('rev-parse','HEAD');
    writeFileSync(join(dir,'.git/FETCH_HEAD'),commit+'\n');
    return commit;
  };
  const initial=add();
  project.status='paused';
  project.schemaVersion=1;
  project.version=(project.version ?? 1)+1;
  const next=add();
  await assert.rejects(sync(dir,dir,initial,{get:fake(next,[])}));
  assert.equal(await sync(dir,dir,initial,{get:fake(next)}),true);
  assert.equal(loadCatalog(join(dir,next))[0].status,'paused');
  assert.equal(await sync(dir,dir,initial),false);
  project.tasks[0].points=99;
  const bad=add();
  await assert.rejects(sync(dir,dir,initial,{get:fake(bad)}));
  assert.equal(readFileSync(join(dir,'current'),'utf8'),next);
});

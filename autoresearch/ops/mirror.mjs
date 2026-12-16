// Populate operator-owned, read-only-to-worker object stores, without a checkout.
// Only catalog pins and the default HEAD of each primary catalog repository.
// Never take a URL or revision from a report.
import {execFileSync} from 'node:child_process';
import {existsSync,lstatSync,mkdirSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadCatalog} from '../validate.mjs';
import {isProjectRepository} from '../schema.mjs';

function run(args) {
  return execFileSync('git',args,{cwd:'/',timeout:120_000,maxBuffer:16384,encoding:'utf8',
    stdio:['ignore','pipe','ignore'],env:{PATH:'/usr/bin:/bin',GIT_CONFIG_GLOBAL:'/dev/null',
      GIT_CONFIG_NOSYSTEM:'1',GIT_ALLOW_PROTOCOL:'https',GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1'}});
}
function secure(folder) {
  if(!existsSync(folder))mkdirSync(folder,{mode:0o700});
  const info=lstatSync(folder);
  if(!info.isDirectory()||realpathSync(folder)!==folder||(info.mode&0o077)||info.uid!==process.getuid())
    throw Error('Use an operator-owned, private mirror directory without symlinks');
}
export function populate(directory,projects,git=run) {
  if(!directory)throw Error('Set SOURCE_MIRRORS to a private directory');
  const root=resolve(directory);
  secure(root);
  const stores=new Map();
  for(const project of projects)for(const source of [project,...project.sources??[]]) {
    const {repository,revision}=source;
    if(!isProjectRepository(repository)||!/^[-\w.]+\/[-\w.]+$/.test(repository)||repository.endsWith('.git')||
      repository.split('/').some(s=>s==='.'||s==='..')||typeof revision!=='string'||
      !/^[a-f0-9]{40}$/.test(revision)||/^0+$/.test(revision))throw Error('Invalid mirror pin');
    const store=stores.get(repository)??{pins:new Set(),primary:false};
    store.pins.add(revision);
    if(source===project)store.primary=true;
    stores.set(repository,store);
  }
  const completed=[];
  for(const [repository,{pins,primary}] of stores) {
    const url='https://github.com/'+repository+'.git';
    const dest=join(root,repository+'.git');
    secure(join(root,repository.split('/')[0]));
    secure(dest);
    const call=(...args)=>git(['--git-dir='+dest,'--no-replace-objects','-c','core.hooksPath=/dev/null',
      '-c','transfer.fsckObjects=true','-c','http.followRedirects=false','-c','credential.helper=',...args]);
    if(!existsSync(join(dest,'HEAD')))call('init','--bare','--template=','--quiet');
    if(primary){
      // Resolve before fetching. Never retain a moving branch alias or use
      // an upstream ref name as input to the local repository.
      const advertised=call('ls-remote','--exit-code',url,'HEAD');
      const head=/^([a-f0-9]{40})\tHEAD\n?$/.exec(advertised)?.[1];
      if(!head||/^0+$/.test(head))throw Error('Default HEAD verification failed');
      pins.add(head);
    }
    for(const revision of pins){
      const ref='refs/autoethsearch/'+revision;
      // Preserve every earlier HEAD for assignments already in progress.
      if(!existsSync(join(dest,ref)))call('fetch','--no-tags','--no-recurse-submodules','--depth=1',
        '--no-auto-maintenance',url,revision+':'+ref);
      if(call('rev-parse','--verify',ref+'^{commit}').trim()!==revision)throw Error('Mirror verification failed');
      completed.push(repository+'@'+revision);
    }
  }
  return completed;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const {SOURCE_MIRRORS,CATALOG_PATH}=process.env;
  console.log(JSON.stringify(populate(SOURCE_MIRRORS,loadCatalog(CATALOG_PATH))));
}

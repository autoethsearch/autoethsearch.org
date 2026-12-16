// Populate operator-owned, read-only-to-worker object stores, without a checkout.
// Fetches only reviewed catalog pins. Never take a URL or revision from a report.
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
  const completed=new Set();
  for(const project of projects)for(const {repository,revision} of [project,...project.sources??[]]) {
    if(!isProjectRepository(repository)||!/^[-\w.]+\/[-\w.]+$/.test(repository)||repository.endsWith('.git')||
      repository.split('/').some(s=>s==='.'||s==='..')||!/^([a-f0-9]{40})$/.test(revision))throw Error('Invalid mirror pin');
    const key=repository+'@'+revision;
    if(completed.has(key))continue;
    const dest=join(root,repository+'.git');
    secure(join(root,repository.split('/')[0]));
    secure(dest);
    const call=(...args)=>git(['--git-dir='+dest,'--no-replace-objects','-c','core.hooksPath=/dev/null',
      '-c','transfer.fsckObjects=true','-c','http.followRedirects=false','-c','credential.helper=',...args]);
    if(!existsSync(join(dest,'HEAD')))call('init','--bare','--template=','--quiet');
    const ref='refs/autoethsearch/'+revision;
    call('fetch','--no-tags','--no-recurse-submodules','--depth=1','--no-auto-maintenance',
      'https://github.com/'+repository+'.git',revision+':'+ref);
    if(call('rev-parse','--verify',ref+'^{commit}').trim()!==revision)throw Error('Mirror verification failed');
    completed.add(key);
  }
  return [...completed];
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const {SOURCE_MIRRORS,CATALOG_PATH}=process.env;
  console.log(JSON.stringify(populate(SOURCE_MIRRORS,loadCatalog(CATALOG_PATH))));
}

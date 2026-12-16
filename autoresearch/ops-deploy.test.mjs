import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync,readFileSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadCatalog} from './validate.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
test('A digest mismatch blocks installation and a failed smoke test restores the bundle, catalog and database',
  {skip:process.platform!=='linux'},t=>{
    const temp=mkdtempSync(join(tmpdir(),'ae-rollout-'));
    t.after(()=>rmSync(temp,{recursive:true,force:true}));
    const bin=join(temp,'mocks');
    mkdirSync(bin);
    const sha='a'.repeat(40);
    const before='b'.repeat(40);
    const marker='c'.repeat(40);
    const source=join(temp,'bundle.tar');
    // Keep service commands isolated. No services, network or real repository required.
    function mock(name,body) {
      writeFileSync(join(bin,name),'#!/bin/bash\nset -eu\n'+body+'\n',{mode:0o700});
    }
    mock('git',`case "$3" in
      archive) cat "$SOURCE" ;;
      remote) echo https://github.com/autoethsearch/autoethsearch.org.git ;;
      ls-remote) [[ "$4" == origin && "$5" == refs/heads/main ]]; echo "$SHA" ;;
      merge-base) exit 0 ;;
      *) exit 2 ;;
    esac`);
    mock('systemctl',`echo "$*" >> "$AUTOETHSEARCH_ROOT/log"
      case "$2" in
        show) echo inactive ;;
        start)
          if [[ "$3" == autoethsearch.service && -f bundle/autoresearch/validate.mjs ]]; then
            bin/node --input-type=module -e 'import {DatabaseSync} from "node:sqlite";new DatabaseSync("data/preview.db").exec("DELETE FROM example")'
          fi ;;
      esac`);
    mock('sleep','exit 0');
    mock('curl','cat "$AUTOETHSEARCH_ROOT/smoke"');
    execFileSync('tar',['-cf',source,'-C',root,'autoresearch/projects','autoresearch/schema.mjs','autoresearch/validate.mjs','autoresearch/protocol.mjs']);
    const hash=createHash('sha256').update(readFileSync(source)).digest('hex');
    const run=(target,digest)=>spawnSync('bash',[join(root,'autoresearch/ops/deploy.sh'),'install',root,sha,digest],{
      env:{PATH:bin+':/usr/bin:/bin',HOME:temp,AUTOETHSEARCH_ROOT:target,SOURCE:source,SHA:sha},encoding:'utf8'
    });
    for(const ok of [true,false]){
      const target=join(temp,String(ok));
      for(const folder of ['bin','bundle','data','catalog'])mkdirSync(join(target,folder),{recursive:true});
      const write=(file,contents)=>writeFileSync(join(target,file),contents);
      const read=file=>readFileSync(join(target,file),'utf8').trim();
      symlinkSync(process.execPath,join(target,'bin/node'));
      for(const file of ['release','catalog-base'])write(file,before);
      write('catalog/current',marker);
      write('bundle/old','before');
      mkdirSync(join(target,'bundle/autoresearch'));
      write('bundle/autoresearch/protocol.mjs','previous');
      assert.match(run(target,hash).stderr,/Protocol change requires owner approval/);
      write('approved-protocol.sha256',createHash('sha256').update(readFileSync(join(root,'autoresearch/protocol.mjs'))).digest('hex'));
      const path=join(target,'data/preview.db');
      const db=new DatabaseSync(path);
      db.exec("CREATE TABLE example (name TEXT); INSERT INTO example VALUES ('prior data');");
      db.close();
      write('smoke',JSON.stringify({ok,githubEnabled:true,projects:loadCatalog(),operations:{ready:true}}));
      assert.match(run(target,'0'.repeat(64)).stderr,/mismatch/);
      const installed=run(target,hash);
      assert.equal(installed.status,ok?0:1,installed.stderr);
      for(const file of ['release','catalog-base'])assert.equal(read(file),ok?sha:before);
      assert.match(read('log'),/start autoethsearch-tunnel.service\n--user start autoethsearch-sync.timer$/);
      if(ok)assert.throws(()=>read('approved-protocol.sha256'),/ENOENT/);
      if(!ok){
        assert.equal(read('catalog/current'),marker);
        assert.equal(read('bundle/old'),'before');
        const restored=new DatabaseSync(path,{readOnly:true});
        assert.equal(restored.prepare('SELECT name FROM example').get().name,'prior data');
        restored.close();
      }
    }
  });

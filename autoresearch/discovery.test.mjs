import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discovery } from './discovery.mjs';
import { readFileSync } from 'node:fs';
import { loadCatalog } from './validate.mjs';
const catalog=loadCatalog();
const first=catalog[0];
const task=first.tasks[0];
const path='/'+first.id+'/tasks/'+task.id+'/';
const html=readFileSync(new URL('index.html',import.meta.url),'utf8');

test('discovery covers catalog tasks and only public metadata',()=>{
  const serve=discovery('https://autoethsearch.org',catalog,html);
  assert.match(serve(path).bytes,/property="og:image"/);
  assert.ok(serve(path).bytes.includes('rel="canonical" href="https://autoethsearch.org'+path+'"'));
  assert.ok(serve('/llms-full.txt').bytes.includes(task.question));
  assert.ok(serve('/sitemap.xml').bytes.includes(path));
  assert.ok(!serve('/sitemap.xml').bytes.includes('account/'));
  assert.equal(serve('/missing/'),undefined);
  for(const name of ['/connect/abc/','/account/','/people/guest/']) {
    assert.equal(serve(name).index,false);
    assert.ok(!serve(name).bytes.includes('og:image'));
    assert.match(serve(name).bytes,/noindex/);
  }
  const changed=discovery('https://autoethsearch.org',[{...first,name:'A & B $&'}],html);
  assert.ok(changed(path).bytes.includes('A &amp; B $&amp;'));
});

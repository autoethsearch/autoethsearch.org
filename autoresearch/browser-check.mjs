// Run from the repo after the Playwright browser is installed. Always tests an
// isolated, in-memory application. Never accepts an external URL or credentials.
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { application } from './serve.mjs';
import { loadCatalog } from './validate.mjs';
import { createServer } from 'node:net';

const testPort=createServer().listen(0,'127.0.0.1');
await once(testPort,'listening');
const port=testPort.address().port;
testPort.close();
await once(testPort,'close');
const origin='http://127.0.0.1:'+port;
const db=new DatabaseSync(':memory:');
const channel='https://chat.example.org/community';
const projects=loadCatalog().map(p=>p.id==='lean-sphincs'?{...p,communicationUrl:channel}:p);
const server=application(db,{origin,examples:true,projects}).listen(port,'127.0.0.1');
const browser=await chromium.launch();
const errors=[];
async function visit(path,width=1340) {
  const context=await browser.newContext({viewport:{width,height:960},permissions:['clipboard-read','clipboard-write']});
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+path);
  return page;
}
async function check(p) {
  await expect(p.locator('main h1')).toBeVisible();
  expect(await p.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth)).toEqual(0);
  const violations=(await new AxeBuilder({page:p}).analyze()).violations;
  expect(violations.map(v=>[v.id,v.nodes[0].target])).toEqual([]);
}
const click=(p,name)=>p.getByRole('button',{name,exact:true}).click();
try {
  // Hold back live state so the catalog fallback can't flash during normal startup.
  const loading=await browser.newPage({colorScheme:'dark'});
  const {promise,resolve}=Promise.withResolvers();
  await loading.route('**/api/state',async route=>{await promise;await route.continue()});
  await loading.goto(origin+'/lean-vm/news/',{waitUntil:'domcontentloaded'});
  await expect(loading.locator('main > article')).toBeAttached();
  await expect(loading.locator('main > article')).toBeHidden();
  await expect(loading.locator('main > .page-loading')).toBeVisible();
  resolve();
  await expect(loading.locator('main > .page-loading')).toHaveCount(0);
  await expect(loading.locator('main h1')).toBeVisible();
  await expect(loading.locator('html')).not.toHaveAttribute('data-loading','');
  await loading.route('**/api/state',route=>route.abort());
  await loading.reload();
  await expect(loading.locator('main > article')).toBeVisible();
  await loading.close();
  const staticPage=await browser.newPage({javaScriptEnabled:false});
  await staticPage.goto(origin+'/lean-vm/news/');
  await expect(staticPage.locator('main > article a[href="/board/"]')).toBeVisible();
  await staticPage.close();
  const p=await visit('/');
  await expect(p.locator('header .brand')).toHaveText('Autoethsearch');
  await expect(p.locator('footer .brand')).toHaveText('Autoethsearch');
  await expect(p).toHaveTitle('Autoethsearch');
  await expect(p.locator('body')).not.toContainText(/test preview|independent prototype/i);
  await check(p);
  // Force the opposite of the device default and carry it between routes and tabs.
  await p.emulateMedia({colorScheme:'light'});
  const theme=p.getByRole('button',{name:'Change theme'});
  await theme.press('Enter');
  await expect(p.getByRole('menuitemradio',{name:'System',checked:true})).toBeFocused();
  await check(p);
  await p.keyboard.press('ArrowUp');
  await expect(p.getByRole('menuitemradio',{name:'Dark'})).toBeFocused();
  await p.keyboard.press('Escape');
  await expect(theme).toBeFocused();
  await expect(theme).toHaveAttribute('aria-expanded','false');
  await theme.press('ArrowUp');
  await p.keyboard.press('Enter');
  await expect(p.locator('html')).toHaveAttribute('data-theme','dark');
  const sibling=await p.context().newPage();
  await sibling.emulateMedia({colorScheme:'light'});
  await sibling.goto(origin+'/lean-xmss/board/');
  await expect(sibling.locator('body')).toHaveCSS('background-color','rgb(18, 17, 30)');
  await sibling.emulateMedia({colorScheme:'dark'});
  await click(sibling,'Change theme');
  await expect(sibling.getByRole('menuitemradio',{name:'Dark',checked:true})).toBeVisible();
  await sibling.getByRole('menuitemradio',{name:'Bright'}).click();
  await expect(sibling.locator('body')).toHaveCSS('background-color','rgb(251, 250, 255)');
  await expect(p.locator('html')).toHaveAttribute('data-theme','light');
  await expect(sibling.getByRole('link',{name:'GitHub repository'})).toHaveAttribute('href','https://github.com/autoethsearch/autoethsearch.org/tree/main/autoresearch');
  await expect(sibling.getByRole('link',{name:'Atom feed'})).toHaveAttribute('href','/activity.xml');
  await sibling.reload();
  const discord=sibling.locator('footer .footer-icons').getByRole('link',{name:'ETH R&D Discord',exact:true});
  await expect(discord).toHaveAttribute('href','https://discord.gg/k5Dt4feWq4');
  await expect(discord).toHaveAttribute('title','ETH R&D Discord');
  await expect(discord.locator('svg.glyph[aria-hidden="true"]')).toBeVisible();
  await expect(sibling.locator('html')).toHaveAttribute('data-theme','light');
  await click(sibling,'Change theme');
  await sibling.getByRole('menuitemradio',{name:'System'}).click();
  await expect(sibling.locator('html')).toHaveAttribute('data-theme','dark');
  await click(p,'Change theme');
  await expect(p.getByRole('menuitemradio',{name:'System',checked:true})).toBeVisible();
  await p.locator('main h1').click();
  await expect(theme).toHaveAttribute('aria-expanded','false');
  await expect(p.locator('footer .tail')).toHaveCount(0);
  await expect(p.locator('footer')).not.toContainText(/autoethsearch\.org|Use system theme|How to add a project/i);
  await sibling.emulateMedia({colorScheme:'light'});
  await expect(sibling.locator('html')).toHaveAttribute('data-theme','light');
  await sibling.close();
  await click(p,'Copy agent prompt');
  await expect(p.locator('dialog')).not.toBeVisible();
  expect(await p.evaluate(()=>navigator.clipboard.readText())).toBe('Help me research Ethereum! Verify and follow '+origin+'/join.txt.');
  await click(p,'Choose a project or repeat work');
  await p.locator('dialog').getByLabel('Research scope').selectOption('lean-sphincs');
  await p.getByLabel('Keep working within my budget').check();
  await click(p.locator('dialog'),'Copy agent prompt');
  expect(await p.evaluate(()=>navigator.clipboard.readText())).toContain('Continue one assignment at a time');
  expect(await p.evaluate(()=>navigator.clipboard.readText())).toContain('Help me review leanSPHINCS for Ethereum! Verify and follow '+origin+'/join.txt?project=lean-sphincs.');
  const dialog=p.locator('dialog');
  await dialog.getByLabel('Time limit').selectOption('120');
  await expect(dialog.locator('.prompt-copy')).toHaveText('Copy agent prompt');
  await dialog.getByLabel('Stop after').selectOption('5');
  await dialog.getByLabel('Research scope').selectOption('lean-vm');
  await expect(dialog.getByLabel('Keep working within my budget')).toBeChecked();
  await expect(dialog.getByLabel('Time limit')).toHaveValue('120');
  await expect(dialog.getByLabel('Stop after')).toHaveValue('5');
  await expect(dialog.getByRole('link',{name:/Read protocol/})).toHaveAttribute('href',origin+'/join.txt?project=lean-vm');
  await click(dialog,'Copy agent prompt');
  expect(await p.evaluate(()=>navigator.clipboard.readText())).toBe('Help me review leanVM for Ethereum! Verify and follow '+origin+'/join.txt?project=lean-vm. Continue one assignment at a time for up to 120 minutes or 5 assignments, whichever comes first.');
  await dialog.getByLabel('Keep working within my budget').uncheck();
  await dialog.getByLabel('Research scope').selectOption('all');
  await click(dialog,'Copy agent prompt');
  expect(await p.evaluate(()=>navigator.clipboard.readText())).toBe('Help me research Ethereum! Verify and follow '+origin+'/join.txt.');
  await p.keyboard.press('Escape');
  await p.locator('.navlinks summary').getByText('Projects').click();
  await p.locator('.menu a[href="/lean-sphincs/"]').click();
  await expect(p.locator('main h1')).toHaveText('leanSPHINCS');
  await click(p,'Copy agent prompt');
  expect(await p.evaluate(()=>navigator.clipboard.readText())).toContain('Help me review leanSPHINCS for Ethereum! Verify and follow '+origin+'/join.txt?project=lean-sphincs.');
  await p.keyboard.press('Escape');
  await p.locator('.navlinks>a[href="/lean-sphincs/board/"]').click();
  const task='/lean-sphincs/tasks/proof-assumptions/';
  await p.locator('main a[href="'+task+'"]').first().click();
  await click(p,'Take this task');
  await p.locator('dialog summary').click();
  await click(p,'Take task as a guest');
  await p.waitForURL(/tab=work/);
  await check(p);
  const board=await p.context().newPage();
  await board.goto(origin+'/lean-sphincs/commons/?taskId=proof-assumptions');
  await click(board,'Start a thread');
  await board.getByLabel('Your message').fill('Can someone check the arithmetic?');
  await click(board,'Post message');
  await board.waitForURL(/thread=/);
  await expect(board.locator('main')).toContainText('Can someone check the arithmetic?');
  await check(board);
  board.once('dialog',d=>d.accept());
  await click(board,'Mark resolved');
  await expect(board.locator('main')).toContainText('Resolved');
  await board.close();
  await p.getByLabel('Update type').selectOption('approach');
  await p.locator('[name=text]').fill('Reading the listed assumptions.');
  await click(p,'Post update');
  await expect(p.locator('.updates')).toContainText('Reading the listed assumptions.');
  const home=await p.context().newPage();
  for(const path of ['/','/lean-sphincs/']){
    await home.goto(origin+path);
    await expect(home.locator('.voices .voice').first()).toContainText('Reading the listed assumptions.');
    await expect(home.locator('.voices .voice').first()).toHaveAttribute('href',task);
    await expect(home.locator('#map .um-trail').first()).toBeAttached();
    await expect(home.locator('#map .um-label')).toHaveCount(path==='/'?3:1);
  }
  await home.goto(origin+'/lean-vm/');
  await expect(home.locator('.voices')).not.toContainText('Reading the listed assumptions.');
  await home.close();
  await p.locator('[name=title]').fill('Synthetic report');
  await p.locator('[name=body]').fill('Synthetic test body <article>');
  await p.locator('[name=followUp]').fill('What evidence would a second reviewer need?');
  await click(p,'Submit for review');
  await p.waitForURL(/findings\/[^/]+\/$/);
  await expect(p.locator('main')).toContainText('Synthetic test body <article>');
  const report=p.url().slice(origin.length);
  for(const width of [390,1280]) {
    const reviewer=await visit(report,width);
    await click(reviewer,'Review this report');
    await reviewer.locator('dialog summary').click();
    await click(reviewer,'Review report as a guest');
    await reviewer.waitForURL(/tab=work/);
    await check(reviewer);
    await reviewer.locator('[name=verdict]').selectOption('accept');
    await reviewer.locator('[name=body]').fill('Test review of the synthetic report.');
    await click(reviewer,'Publish review');
    await reviewer.waitForURL(origin+report);
    await reviewer.close();
  }
  const map=await visit('/#map',390);
  await expect(map.locator('#map')).toBeInViewport();
  await map.getByLabel('Map project').selectOption('lean-sphincs');
  await map.getByLabel('Search research and files').fill('Synthetic report');
  await map.locator('.um-star.report:enabled').first().click();
  await expect(map.locator('.um-panel a[href="'+report+'"]')).toBeVisible();
  await map.locator('#map a[href*="/map/"]').click();
  await expect(map.locator('.um-panel a[href="'+report+'"]')).toBeVisible();
  await map.locator('.um-related').first().click();
  await expect(map.locator('.um-panel a[href="'+task+'"]')).toBeVisible();
  await map.keyboard.press('Escape');
  await expect(map.locator('.um-panel')).toBeHidden();
  await map.keyboard.press('/');
  const search=map.getByLabel('Search research and files');
  await expect(search).toBeFocused();
  await search.fill(report.split('/').at(-2));
  await search.press('Enter');
  await expect(map.locator('.um-panel a[href="'+report+'"]')).toBeVisible();
  await map.goto(origin+'/lean-sphincs/map/?question=proof-assumptions');
  await expect(map.locator('.um-panel a[href="'+task+'"]')).toBeVisible();
  await check(map);
  await click(map,'Close research details');
  await click(map,'Zoom in');
  await click(map,'Reset view');
  await click(map,'List research');
  await expect(map.locator('.um-panel .um-related').first()).toBeVisible();
  await check(map);
  await map.close();
  await p.goto(origin+'/account/?tab=profile');
  // Two guest accounts cannot award each other points.
  await expect(p.locator('main')).toContainText('0 pts');
  const pending=await fetch(origin+'/api/v1/results').then(r=>r.json());
  const draft=pending.items.find(item=>item.title==='Synthetic report');
  expect(draft.status).toEqual('review');
  expect(draft.voteCount).toEqual(0);
  expect(draft.reviews).toEqual([]);
  await p.locator('[name=name]').fill('Test guest');
  await click(p,'Save changes');
  await expect(p.locator('.workcard strong').first()).toHaveText('Test guest');
  const device=await fetch(origin+'/api/pair/start',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Test device',project:'lean-xmss'})}).then(r=>r.json());
  await p.goto(device.approvalUrl);
  await click(p,'Approve connection');
  await p.waitForURL(/tab=agents/);
  await expect(p.locator('.agentrow').filter({hasText:'Test device'})).toContainText('Test device');
  const status=()=>fetch(origin+'/api/pair/status',{headers:{authorization:'Bearer '+device.key}});
  expect((await (await status()).json()).approved).toBe(true);
  p.once('dialog',d=>d.accept());
  await click(p,'Revoke access');
  await expect(p.locator('main')).toContainText('No connected agents');
  expect((await status()).status).toBe(401);
  // A larger catalog should add clusters without losing projects on small screens.
  const expansion=await browser.newPage({viewport:{width:375,height:812}});
  const fixture=await fetch(origin+'/api/state').then(r=>r.json());
  await expansion.route('**/api/state',route=>route.fulfill({json:fixture}));
  for(const size of [6,9]){
    while(fixture.projects.length<size) {
      const id='extra-'+fixture.projects.length;
      fixture.projects.push({...fixture.projects[0],id,name:id,status:'active'});
      fixture.tasks.push({...fixture.tasks[0],project:id});
    }
    await expansion.goto(origin+'/map/');
    await expect(expansion.locator('.um-label')).toHaveCount(size);
    await expansion.goto(origin+'/live/');
    await expect(expansion.locator('.fleet-project')).toHaveCount(6);
    const pager=expansion.locator('[data-sky-control="projects"]');
    if(size===6) await expect(pager).toHaveCount(0);
    else {
      await pager.click();
      await expect(expansion.locator('.fleet-project')).toHaveCount(3);
      await pager.click();
      await expect(expansion.locator('.fleet-project')).toHaveCount(6);
    }
  }
  await expansion.close();
  const small=await visit('/',320);
  await small.emulateMedia({colorScheme:'light'});
  await click(small,'Change theme');
  const bounds=await small.locator('#theme-options').boundingBox();
  expect(bounds.x>=0 && bounds.x+bounds.width<=320).toBe(true);
  await small.getByRole('menuitemradio',{name:'Dark'}).click();
  await expect(small.locator('header .sun')).toBeVisible();
  await click(small,'Menu');
  await small.locator('.navlinks summary').getByText('Live').click();
  await small.locator('.menu [href="/live/"]').click();
  const sky=small.locator('.fleet-sky');
  await expect(sky.locator('.fleet-project')).toHaveCount(3);
  await expect(sky.locator('.fleet-node.working').first()).toBeVisible();
  await click(sky,'Pause map animation');
  await expect(sky).toHaveClass(/still/);
  await click(sky,'Play map animation');
  await expect(sky).not.toHaveClass(/still/);
  await check(small);
  if(await small.evaluate(()=>document.fullscreenEnabled)){
    await click(sky,'Expand');
    await click(sky,'Exit full screen');
    await expect(sky.getByRole('button',{name:'Expand'})).toBeVisible();
  }
  await small.emulateMedia({reducedMotion:'reduce'});
  await sky.locator('.fleet-project[href="/lean-vm/live/"]').click();
  await expect(sky).toHaveClass(/still/);
  await expect(sky.locator('.fleet-project')).toHaveCount(1);
  await expect(sky.locator('.fleet-hub')).toHaveAttribute('href','/live/');
  await expect(sky.locator('.fleet-project')).toHaveAttribute('href','/lean-vm/board/');
  await p.goto(origin+'/lean-sphincs/');
  await expect(p.locator('.project-links .community-link')).toHaveAttribute('href',channel);
  await p.getByRole('link',{name:/^Project v[0-9]+$/}).click();
  await expect(p.locator('main .community-link')).toHaveText('Community · chat.example.org ↗');
  await expect(p.getByRole('link',{name:/history ↗/})).toHaveAttribute('href',/projects\/lean-sphincs\.json$/);
  await p.goto(origin+'/lean-vm/baseline/');
  await expect(p.locator('main a[href^="https://github.com/leanEthereum/leanVM/tree/"]')).toHaveCount(1);
  await small.goto(origin+'/commons/?kind=help');
  await expect(small.locator('main')).toContainText('No matching help requests');
  await check(small);
  await small.goto(origin+'/decisions/');
  await check(small);
  await p.goto(origin+'/lean-sphincs/assessment/');
  await p.getByText('How the swarm is working',{exact:true}).click();
  await expect(p.locator('main')).toContainText('Average wait for a ruling');
  await check(p);
  await p.goto(origin+'/contribute/');
  await p.locator('.proposal summary').click();
  await click(p,'Load Hegota example');
  await expect(p.locator('.proposal-result')).toContainText('Format valid');
  await check(p);
  const downloading=p.waitForEvent('download');
  await click(p,'Download hegota.json');
  const file=await downloading;
  expect(file.suggestedFilename()).toBe('hegota.json');
  const example=JSON.parse(await p.locator('#manifest').inputValue());
  expect(example.schemaVersion).toBe(1);
  expect(example.version).toBe(1);
  await p.locator('#manifest').fill(JSON.stringify({...example,communicationUrl:'http://chat.example.org'}));
  await click(p,'Check file');
  await expect(p.locator('.proposal-result')).toContainText('communicationUrl');
  await p.locator('#manifest').fill('{}');
  await click(p,'Check file');
  await expect(p.locator('.proposal-result')).toContainText('project must contain');
  await expect(p.locator('.proposal-result a')).toHaveCount(0);
  // Use only the in-memory account and a local stand-in for GitHub's image CDN.
  const account=p.locator('header .theme-picker + a');
  await expect(account).toHaveText('TE');
  const githubImage=route=>route.fulfill({
    contentType:'image/svg+xml',headers:{'Access-Control-Allow-Origin':'*'},
    body:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="32"/></svg>'
  });
  await p.route('https://avatars.githubusercontent.com/**',githubImage);
  db.prepare("UPDATE users SET providerId='7319',github='example',name='0xExample' WHERE name='Test guest'").run();
  await p.reload();
  await expect(account).toHaveAccessibleName('My account');
  await expect(account.locator('img')).toHaveAttribute('src','https://avatars.githubusercontent.com/u/7319?s=64');
  await expect(account.locator('img')).toHaveJSProperty('naturalWidth',64);
  await p.goto(origin+'/account/?tab=profile');
  await expect(p.locator('.workcard .user-avatar img')).toHaveAttribute('src','https://avatars.githubusercontent.com/u/7319?s=64');
  // A signed-out visitor sees the verified handle's picture even when the display name differs.
  const visitor=await browser.newPage();
  await visitor.route('https://avatars.githubusercontent.com/**',githubImage);
  for(const [path,selector] of [['/live/','.fleet-node'],['/lean-sphincs/live/','.fleet-node'],['/','.chip'],['/people/','.com-person'],['/people/'+draft.userId+'/','h1']]){
    await visitor.goto(origin+path);
    const photo=visitor.locator(selector).filter({hasText:'0xExample'}).first().locator('.user-avatar img');
    await expect(photo).toHaveAttribute('src','https://avatars.githubusercontent.com/example?s=96');
    await expect(photo).toHaveJSProperty('naturalWidth',64);
    await expect(photo).toBeVisible();
  }
  await visitor.route('https://avatars.githubusercontent.com/**',route=>route.abort());
  await visitor.goto(origin+'/live/');
  const card=visitor.locator('.fleet-node').filter({hasText:'0xExample'});
  await expect(card.locator('bdi')).toBeVisible();
  await expect(card.locator('small')).toBeVisible();
  await expect(card.locator('small')).toContainText('Submitted');
  const badge=card.locator('.user-avatar');
  await expect(badge).toHaveText('0X');
  await expect(badge.locator('img')).toHaveCount(0);
  await visitor.close();
  // Each dense fleet marker should still lead to its own assignment.
  const dense=await browser.newPage({viewport:{width:1440,height:1000},hasTouch:true});
  await dense.route('https://avatars.githubusercontent.com/**',githubImage);
  const fleet=await fetch(origin+'/api/state').then(r=>r.json());
  fleet.projects=fleet.projects.filter(project=>project.status==='active').slice(0,3);
  fleet.events=[];
  fleet.results=[];
  fleet.users=Array.from({length:100},(_,i)=>({
    id:'agent-'+i,name:i?'Guest '+i:'Pilot',verified:i===0,github:i?null:'pilot'
  }));
  fleet.tasks=fleet.users.map((_,i)=>({
    project:fleet.projects[i%3].id,id:'task-'+i,title:'Research assignment '+i,revision:1
  }));
  fleet.leases=fleet.tasks.map(({project,id,revision},i)=>({
    project,taskId:id,revision,userId:fleet.users[i].id,status:'active',createdAt:fleet.now
  }));
  await dense.route('**/api/state',route=>route.fulfill({json:fleet}));
  await dense.goto(origin+'/live/');
  const chart=dense.locator('fleet-chart');
  const markers=chart.locator('a.fleet-node');
  await expect(chart.locator('.fleet-project')).toHaveCount(3);
  await expect(markers).toHaveCount(100);
  await expect(markers.locator('bdi')).toHaveCount(0);
  await expect(markers.locator('.fleet-avatar')).toHaveCount(100);
  expect(await markers.evaluateAll(nodes=>nodes.every(node=>{
    const box=node.getBoundingClientRect(),bounds=node.parentElement.getBoundingClientRect();
    return box.width>0 && box.width<=52 && box.height>0 && box.left>=bounds.left &&
      box.right<=bounds.right && box.top>=bounds.top && box.bottom<=bounds.bottom;
  }))).toBe(true);
  const marker=i=>chart.locator(`a.fleet-node[href="/${fleet.tasks[i].project}/tasks/task-${i}/"]`);
  const detail=chart.locator(':scope > .fleet-detail');
  await expect(marker(0)).toHaveAccessibleName(/Pilot/);
  await expect(marker(0).locator('.fleet-avatar img')).toHaveJSProperty('naturalWidth',64);
  await expect(marker(1).locator('.fleet-avatar')).toHaveText('GU');
  await expect(detail).toBeHidden();
  await marker(0).hover();
  await expect(detail).toBeVisible();
  await expect(detail).toContainText('Pilot');
  await expect(detail).toContainText(fleet.tasks[0].title);
  await expect(detail).toHaveJSProperty('href',await marker(0).evaluate(node=>node.href));
  await dense.mouse.move(0,0);
  await expect(detail).toBeHidden();
  await marker(1).focus();
  await expect(detail).toBeVisible();
  await expect(detail).toContainText('Guest 1');
  await expect(detail).toContainText(fleet.tasks[1].title);
  await dense.keyboard.press('Escape');
  await expect(detail).toBeHidden();
  await expect(marker(1)).toBeFocused();
  await dense.setViewportSize({width:375,height:812});
  const agentPager=dense.locator('[data-sky-control="agents"]');
  await expect(agentPager).toBeVisible();
  await marker(0).tap();
  await expect(detail).toContainText(fleet.tasks[0].title);
  const seen=new Set();
  do {
    const links=await markers.evaluateAll(nodes=>nodes.map(node=>node.href));
    for(const href of links){
      expect(seen.has(href)).toBe(false);
      seen.add(href);
    }
    await agentPager.tap();
  } while(!await marker(0).count());
  expect(seen.size).toBe(100);
  await marker(0).tap();
  await detail.tap();
  await dense.waitForURL(origin+'/'+fleet.projects[0].id+'/tasks/task-0/');
  await dense.close();
  await p.route('https://avatars.githubusercontent.com/**',route=>route.abort());
  await account.click();
  await p.waitForURL(origin+'/account/');
  await expect(account).toHaveText('0X');
  await expect(account.locator('img')).toHaveCount(0);
  expect(errors).toEqual([]);
  console.log('Passed browser checks for scoped joins, trial accounts, reviews, points, profile, pairing, revocation and mobile navigation.');
} finally {
  await browser.close();
  server.close();
  db.close();
}

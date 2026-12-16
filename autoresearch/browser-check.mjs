// Run from the repo after the Playwright browser is installed. Always tests an
// isolated, in-memory application. Never accepts an external URL or credentials.
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { chromium, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { application } from './serve.mjs';
import { createServer } from 'node:net';

const testPort=createServer().listen(0,'127.0.0.1');
await once(testPort,'listening');
const port=testPort.address().port;
testPort.close();
await once(testPort,'close');
const origin='http://127.0.0.1:'+port;
const db=new DatabaseSync(':memory:');
const server=application(db,{origin,examples:true}).listen(port,'127.0.0.1');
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
  const p=await visit('/');
  await check(p);
  await click(p,'Join all projects →');
  await p.locator('dialog select').selectOption('lean-sphincs');
  await p.getByLabel('Keep working within my budget').check();
  await click(p,'Copy prompt');
  expect(await p.evaluate(()=>navigator.clipboard.readText())).toContain('Continue one assignment at a time');
  expect(await p.evaluate(()=>navigator.clipboard.readText())).toContain('/protocol.txt?project=lean-sphincs');
  await p.keyboard.press('Escape');
  await p.locator('.navlinks summary').getByText('Projects').click();
  await p.locator('.menu a[href="/lean-sphincs/"]').click();
  await expect(p.locator('main h1')).toHaveText('leanSPHINCS');
  await p.locator('.navlinks>a[href="/lean-sphincs/board/"]').click();
  const task='/lean-sphincs/tasks/proof-assumptions/';
  await p.locator('main a[href="'+task+'"]').first().click();
  await click(p,'Take this task');
  await p.locator('dialog summary').click();
  await click(p,'Take task as a guest');
  await p.waitForURL(/tab=work/);
  await check(p);
  await p.locator('[name=text]').fill('Reading the listed assumptions.');
  await click(p,'Post update');
  await expect(p.locator('.updates')).toContainText('Reading the listed assumptions.');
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
  await p.goto(origin+'/account/?tab=profile');
  await expect(p.locator('main')).toContainText('8 pts');
  await p.locator('[name=name]').fill('Test guest');
  await click(p,'Save changes');
  await expect(p.locator('.workcard strong').first()).toHaveText('Test guest');
  const device=await fetch(origin+'/api/pair/start',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Test device',project:'lean-xmss'})}).then(r=>r.json());
  await p.goto(device.approvalUrl);
  await click(p,'Approve connection');
  await p.waitForURL(/tab=agents/);
  await expect(p.locator('.agentrow')).toContainText('Test device');
  const status=()=>fetch(origin+'/api/pair/status',{headers:{authorization:'Bearer '+device.key}});
  expect((await (await status()).json()).approved).toBe(true);
  p.once('dialog',d=>d.accept());
  await click(p,'Revoke access');
  await expect(p.locator('main')).toContainText('No connected agents');
  expect((await status()).status).toBe(401);
  const small=await visit('/',320);
  await click(small,'Menu');
  await small.locator('.navlinks summary').getByText('Live').click();
  await small.locator('.menu [href="/live/"]').click();
  await check(small);
  await p.goto(origin+'/contribute/');
  await p.locator('.proposal summary').click();
  await click(p,'Load Hegota example');
  await expect(p.locator('.proposal-result')).toContainText('Format valid');
  await check(p);
  const downloading=p.waitForEvent('download');
  await click(p,'Download hegota.json');
  const file=await downloading;
  expect(file.suggestedFilename()).toBe('hegota.json');
  await p.locator('#manifest').fill('{}');
  await click(p,'Check file');
  await expect(p.locator('.proposal-result')).toContainText('project must contain');
  await expect(p.locator('.proposal-result a')).toHaveCount(0);
  expect(errors).toEqual([]);
  console.log('Passed browser checks for scoped joins, trial accounts, reviews, points, profile, pairing, revocation and mobile navigation.');
} finally {
  await browser.close();
  server.close();
  db.close();
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectPublicSite} from './edge/monitor.mjs';

test('scheduled public checks fail on outage, drift, stale data and incidents', async () => {
  const now = Date.now();
  const project = {state:'current', checkedAt:new Date(now).toISOString()};
  const operations = {ready:true, projects:[project,{state:'paused'}]};
  const read = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(new URL(url).origin, 'https://autoethsearch.org');
    return Response.json(url.endsWith('/health') ? {ok:true,projects:2} : {ok:true,operations});
  };
  await inspectPublicSite(read, now);
  await assert.rejects(inspectPublicSite(async () => new Response(null,{status:503})), /unavailable/);
  await assert.rejects(inspectPublicSite(read, now + 21 * 60000), /stale/);
  operations.ready = false;
  await assert.rejects(inspectPublicSite(read, now), /catalog/);
  operations.ready = true;
  project.state = 'drift';
  await assert.rejects(inspectPublicSite(read, now), /changed/);
  operations.incidents = [{status:'open'}];
  await assert.rejects(inspectPublicSite(read, now), /incident/);
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker from './edge/homepage.mjs';

const home = 'https://autoethsearch.org/';
test('Successful, conditional, redirected and 4xx responses pass through intact with cookies', async t => {
  const request = new Request(home + '?project=lean-vm', {headers: {Cookie: 'session=original'}});
  for (const status of [200, 204, 301, 302, 304, 401, 403, 404, 429]) {
    const upstream = new Response(status === 200 ? 'Unbuffered HTML' : null, {status});
    upstream.headers.append('Set-Cookie', 'one=1; HttpOnly');
    upstream.headers.append('Set-Cookie', 'two=2; HttpOnly');
    if (status === 302) upstream.headers.set('Location', '/login/');
    const call = t.mock.method(globalThis, 'fetch', async () => upstream);
    const response = await worker.fetch(request);
    assert.equal(response, upstream);
    assert.equal(response.bodyUsed, false);
    assert.equal(call.mock.callCount(), 1);
    const [arg, options] = call.mock.calls[0].arguments;
    assert.equal(arg, request);
    assert.equal(arg.headers.get('Cookie'), 'session=original');
    assert.deepEqual(options, {cache: 'no-store', redirect: 'manual'});
    call.mock.restore();
  }
});

test('All origin 5xx including HTTP 530 and connection errors yield a private read-only page', async t => {
  const request = new Request(home + '?sensitive_query=private', {headers: {Cookie: 'secretCookie'}});
  let status, cancelled = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (!status) throw Error('private tunnel error');
    return new Response(new ReadableStream({cancel() { cancelled++; }}), {
      status, headers: {'Set-Cookie': 'secretCookie'}
    });
  });
  for (status of [500, 502, 503, 504, 522, 530, 599, null]) {
    const response = await worker.fetch(request);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('Retry-After'), '60');
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    assert.equal(response.headers.get('Set-Cookie'), null);
    assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
    const body = await response.text();
    assert.match(body, /temporarily offline/);
    for (const repo of ['ethereum/lean-sphincs', 'ethereum/lean-xmss', 'leanEthereum/leanVM', 'ethfleet/sphincs.review']) {
      assert(body.includes('https://github.com/' + repo));
    }
    assert.doesNotMatch(body, /private|sensitive_query|secretCookie|<script|<form|login|\/api\//i);
    const styles = body.match(/<style>(.*?)<\/style>/s)[1];
    const hash = createHash('sha256').update(styles).digest('base64');
    assert(response.headers.get('Content-Security-Policy').includes("style-src 'sha256-" + hash + "'"));
  }
  assert.equal(cancelled, 7);
});

test('HEAD outage preserves availability semantics without a response body', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {status: 530}));
  const response = await worker.fetch(new Request(home, {method: 'HEAD'}));
  assert.equal(response.status, 503);
  assert.equal(response.body, null);
  assert.match(response.headers.get('Content-Type'), /^text\/html/);
});

test('No intervention for writes, authentication, API, other paths or unrelated hosts', async t => {
  const unavailable = new Response('origin', {status: 530});
  const call = t.mock.method(globalThis, 'fetch', async () => unavailable);
  for (const request of [
    ...['POST', 'PUT', 'OPTIONS', 'DELETE'].map(method => new Request(home, {method})),
    ...['api/state', 'api/v1/status', 'protocol.txt', 'login/github', 'auth/github/callback?code=x',
      'app.mjs', 'board/'].map(path => new Request(home + path)),
    new Request('https://autoethsearch.com/'), new Request('http://autoethsearch.org/')
  ]) {
    assert.equal(await worker.fetch(request), unavailable);
    const args = call.mock.calls.at(-1).arguments;
    assert.equal(args.length, 1);
    assert.equal(args[0], request);
  }
  call.mock.mockImplementation(async () => { throw Error('network failure'); });
  await assert.rejects(worker.fetch(new Request(home + 'api/state')), /network failure/);
});

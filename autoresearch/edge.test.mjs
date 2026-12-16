import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createFallback} from './edge/homepage.mjs';
import {build, publicCatalog} from './edge/build.mjs';

// Exercise exactly the single module uploaded to the edge.
const worker = (await import('data:text/javascript;base64,' + Buffer.from(build()).toString('base64'))).default;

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
  const request = new Request(home + '?sensitive_query=private_input', {headers: {Cookie: 'secretCookie'}});
  let status, cancelled = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (!status) throw Error('private_input tunnel error');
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
    for (const repo of [...publicCatalog().map(p => p.repository), 'autoethsearch/autoethsearch.org']) {
      assert(body.includes('https://github.com/' + repo));
    }
    assert.doesNotMatch(body, /private_input|sensitive_query|secretCookie|<script|<form|href="\/(login|api)\//i);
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
      'join.txt', 'account/', 'connect/', 'app.mjs', 'lean-vm/tasks/missing/', 'lean-vm/account/',
      'lean-vm/tasks/aggregation-scope/edit/', 'lean-vm/tasks/%61ggregation-scope/'].map(path => new Request(home + path)),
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

test('Offline board and project pages link only known task titles and pinned sources', async t => {
  const projects = publicCatalog();
  const patterns = createFallback(projects).patterns;
  const call = t.mock.method(globalThis, 'fetch', async () => new Response('private_input', {status: 502}));
  async function visit(path) {
    const response = await worker.fetch(new Request(home + path + '?identity=private_input'));
    assert.equal(response.status, 503);
    const html = await response.text();
    assert.match(html, /saved directory may be out of date/);
    assert.doesNotMatch(html, /private_input|identity=|<script|<form|href="\/(api\/|join\.txt|protocol\.txt)/i);
    assert(html.includes('class="retry" href="/' + path + '"'));
    return html;
  }
  for (const path of ['projects/', 'desk/', 'agenda/', 'baseline/']) {
    assert(patterns.includes(home + path));
    await visit(path);
  }
  const board = await visit('board/');
  for (const p of projects) {
    const project = await visit(p.id + '/');
    assert(patterns.includes(home + p.id + '/tasks/*'));
    assert(project.includes('https://github.com/' + p.repository + '/tree/' + p.revision));
    for (const task of p.tasks) {
      const path = p.id + '/tasks/' + task.id + '/';
      const detail = await visit(path);
      for (const page of [project, board]) assert(page.includes('href="/' + path + '"'));
      for (const id of task.dependsOn ?? []) assert(detail.includes('/' + p.id + '/tasks/' + id + '/'));
    }
  }
  assert.equal(call.mock.callCount(), 5 + projects.length + projects.flatMap(p => p.tasks).length);
  assert.doesNotMatch(build(), /communicationUrl|"(question|points|slots|status|priority|methods)"\s*:/);
});

test('The saved directory escapes catalog labels and never interpolates query strings', async t => {
  const [project] = publicCatalog();
  project.name = project.summary = project.tasks[0].title = '<b>"hello" &</b>';
  const local = createFallback([project]);
  t.mock.method(globalThis, 'fetch', async () => { throw Error('unreachable'); });
  const html = await (await local.fetch(new Request(home + 'board/?q=secret'))).text();
  assert.equal(html.match(/&lt;b&gt;&quot;hello&quot; &amp;&lt;\/b&gt;/g).length, 3);
  assert.doesNotMatch(html, /secret|<b>/);
});

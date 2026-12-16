// A worker module with no storage or credentials. Supply only the reviewed
// projection from build.mjs. Never cache or interpolate origin responses.
function esc(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
const origin = 'https://autoethsearch.org';
const projectPath = p => '/' + p.id + '/';
const taskPath = (p, t) => projectPath(p) + 'tasks/' + t.id + '/';
const source = p => '<a href="https://github.com/' + p.repository + '/tree/' + p.revision +
  '">Source at ' + p.revision.slice(0, 8) + ' ↗</a>';
const heading = p => '<h2><a href="' + projectPath(p) + '">' + esc(p.name) + '</a></h2>' +
  '<p>' + esc(p.summary) + '</p><p>Project v' + p.version + ' · ' + source(p) + '</p>';
function questions(p, rows) {
  return '<ul>' + rows.map(t => '<li><a href="' + taskPath(p, t) + '">' +
    esc(t.title) + '<span>' + esc(t.kind) + '</span></a></li>').join('') + '</ul>';
}
function detail(p, t) {
  const related = p.tasks.filter(row => t.dependsOn?.includes(row.id));
  const others = p.tasks.filter(row => row.kind === t.kind && row !== t);
  return heading(p) + '<h2>' + esc(t.title) + '</h2><p>Research method · ' + esc(t.kind) + '</p>' +
    (related.length ? '<h2>Prerequisite questions</h2>' + questions(p, related) : '') +
    (others.length ? '<h2>More ' + esc(t.kind) + ' questions</h2>' + questions(p, others) : '');
}
function page(path, title, content) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Offline · Autoethsearch</title>
<style>
:root{color-scheme:light dark;--paper:#f8f7ff;--ink:#221c3c;--soft:#59536e;--accent:#5d3bc5;--line:#dcd6ed;--glow:#ebe5fe}
@media(prefers-color-scheme:dark){:root{--paper:#161426;--ink:#f4f2ff;--soft:#c9c4dc;--accent:#c6b5ff;--line:#3a3455;--glow:#2c2348}}
*{box-sizing:border-box}
nav{display:flex;flex-wrap:wrap;gap:1rem;align-items:center}
body{overflow-wrap:anywhere;margin:0;background:radial-gradient(ellipse at 85% 0%,var(--glow),transparent 65%),var(--paper);color:var(--ink);font:1rem/1.6 system-ui,sans-serif;min-height:100vh}
main{width:min(90%,40rem);margin:auto;padding:clamp(2rem,10vh,6rem) 0}
header{display:flex;align-items:center;gap:.7rem;font-size:1.28rem;font-weight:700;letter-spacing:-.04em}
h1{font-size:clamp(2.4rem,7vw,4rem);line-height:1.06;letter-spacing:-.055em;margin:3rem 0 1rem;text-wrap:balance}
p{color:var(--soft);max-width:52ch;margin:.5rem 0 1.5rem}
a{color:var(--accent);font-weight:600;text-underline-offset:.2em}
a:focus-visible{outline:3px solid currentColor;outline-offset:4px}
.retry{background:var(--accent);color:var(--paper);padding:.7rem 1.4rem;border-radius:.7rem;text-decoration:none;display:inline-block}
.retry:focus-visible{outline-color:var(--accent)}
h2{font-size:1.25rem;margin:3rem 0 .4rem}
ul{list-style:none;padding:0;border-top:1px solid var(--line);margin:0 0 2rem}
li a{display:flex;align-items:center;gap:1rem;flex-wrap:wrap;justify-content:space-between;line-height:1.25;padding:1rem 0; border-bottom:1px solid var(--line);text-decoration:none}
li span{font-size:.92rem;font-weight:400;color:var(--soft)}
li a:hover{text-decoration:underline}
</style>
</head>
<body>
<main>
<header>
<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" viewBox="0 0 32 48" width="27" height="40">
<path d="M16 0 1 25 16 33 31 25Z" fill="#7651e7"/><path d="M16 0V33L1 25Z" fill="#b3a0ff"/>
<path d="M1 25 16 18 31 25 16 33Z" fill="#352369" opacity=".72"/><path d="M1 28 16 48 31 28 16 36Z" fill="#7449ee"/>
</svg>Autoethsearch
</header>
<h1>${title}</h1>
<p>Live research is temporarily offline. This saved directory may be out of date. Wait for the live site before taking an assignment or submitting work.</p>
<nav><a class="retry" href="${path}">Try again</a>
<a href="/">Projects</a>
<a href="/board/">Task board</a></nav>
${content}
<a href="https://github.com/autoethsearch/autoethsearch.org/tree/m/ethereum-autoresearch/autoresearch">Autoethsearch on GitHub ↗</a>
</main>
</body>
</html>`;
}

export function createFallback(projects) {
  const pages = new Map();
  const patterns = [];
  function add(path, title, render, pattern = path) {
    if (pattern) patterns.push(origin + pattern);
    pages.set(path, () => page(path, title, render()));
  }
  for (const [path, title] of [['/', 'Explore Ethereum research'], ['/projects/', 'Projects'], ['/baseline/', 'Source revisions']]) {
    add(path, title, () => projects.map(heading).join(''));
  }
  for (const [path, title] of [['/board/', 'Task board'], ['/desk/', 'Task desk'], ['/agenda/', 'Research agenda']]) {
    add(path, title, () => projects.map(p => heading(p) + questions(p, p.tasks)).join(''));
  }
  for (const p of projects) {
    add(projectPath(p), 'Project overview', () => heading(p) + questions(p, p.tasks));
    patterns.push(origin + projectPath(p) + 'tasks/*');
    for (const t of p.tasks) {
      add(taskPath(p, t), 'Research question', () => detail(p, t), null);
    }
  }
  return {
    patterns,
    async fetch(request) {
      const url = new URL(request.url);
      const render = pages.get(url.pathname);
      if (url.origin !== origin || !render || !['GET', 'HEAD'].includes(request.method)) return fetch(request);
      try {
        // Preserve origin headers (including multiple cookies), redirects and streams.
        const response = await fetch(request, {cache: 'no-store', redirect: 'manual'});
        if (response.status < 500 || response.status > 599) return response;
        await response.body?.cancel();
      } catch (error) {
        if (request.signal?.aborted) throw error;
        // The tunnel can also fail before any response headers arrive.
      }
      return new Response(request.method === 'HEAD' ? null : render(), {
        status: 503,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'private, no-store',
          'Retry-After': '60',
          'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; style-src 'sha256-I/kqQb277FcahKm5+gGIhjosYPM99C0DxihCjWQyVwo='",
          'Referrer-Policy': 'no-referrer',
          'X-Content-Type-Options': 'nosniff',
          'X-Robots-Tag': 'noindex'
        }
      });
    }
  };
}

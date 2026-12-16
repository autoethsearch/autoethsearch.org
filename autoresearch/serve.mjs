// Self-contained branch preview. The server never reads production credentials or sends work.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { loadCatalog } from './validate.mjs';

const catalog = loadCatalog();
const resources = new Map([['/projects.json', ['application/json', JSON.stringify(catalog)]]]);
function resource(path, type, file = path.slice(1)) {
  resources.set(path, [type, readFileSync(new URL(file, import.meta.url))]);
}
resource('/', 'text/html; charset=utf-8', 'index.html');
resource('/styles.css', 'text/css');
for (const name of ['app','pool']) resource('/'+name+'.mjs','text/javascript');
resource('/orbit.svg','image/svg+xml');
resource('/tree.svg','image/svg+xml','../site/src/assets/tree.svg');
for (const font of ['dm-sans','instrument-serif-italic']) {
  resource('/'+font+'.woff2','font/woff2','../site/src/assets/'+font+'.woff2');
}
resource('/sphinx.webp','image/webp','../site/src/assets/sphinx.webp');
resource('/architecture','text/plain; charset=utf-8','ARCHITECTURE.md');
resource('/contribute','text/plain; charset=utf-8','CONTRIBUTING.md');
resource('/example.json','application/json','examples/hegota.json');

const server = createServer((req,res) => {
  const match = resources.get(req.url.split('?')[0]);
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
  if (!match) return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type':match[0]});
  res.end(match[1]);
});
server.listen(Number(process.env.PORT || 4577),'127.0.0.1',() => {
  console.log('Ethereum Autoresearch preview on http://127.0.0.1:'+server.address().port);
});

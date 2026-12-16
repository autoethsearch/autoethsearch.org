import {draw, key, prompt, score} from './pool.mjs';

const $ = selector => document.querySelector(selector);
const dialog = $('dialog');
const panel = $('#panel');
const storageKey = 'ethereum-autoresearch-demo-v1';
let projects = [];
let accepted = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(storageKey));
  if (Array.isArray(saved)) accepted = new Set(saved);
} catch { /* Private browsing can disable storage. Session scores still work. */ }

function node(tag,text,cls) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function button(label,fn,cls='outline') {
  const b = node('button',label,cls);
  b.addEventListener('click',fn);
  return b;
}
function source(p) {
  const link = node('a',p.repository+' ↗','source');
  link.href = 'https://github.com/'+p.repository+'/tree/'+p.revision;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
function actions(...items) {
  const box = node('div',null,'actions');
  box.append(...items);
  return box;
}
function open(...contents) {
  panel.replaceChildren(...contents);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  const title = $('#dialog-title');
  title.tabIndex = -1;
  title.focus({preventScroll:true});
}
function heading(name) {
  const h = node('h2',name);
  h.id = 'dialog-title';
  return h;
}
function save() {
  try { localStorage.setItem(storageKey,JSON.stringify([...accepted])); } catch {}
  render();
}
function drawNext(scope,prev) {
  const result = draw(projects,scope,accepted,prev);
  if (result) return assignment(result.project,result.task,scope);
  const title = scope === 'all' ? 'All projects' : projects.find(p=>p.id===scope).name;
  open(node('div',title,'eyeline'),heading('No more sample tasks'),
    node('p','You’ve completed the available questions here. Reset the demo in My points to try again.'),
    button('View my points',()=>{ dialog.close();location.hash='scores'; },'primary'));
}
function assignment(p,t,scope) {
  const id = key(p,t);
  const caption = scope === 'all' ? 'All projects  /  '+p.name : p.name+' only';
  const info = node('div',t.kind+'   ·   '+t.points+' pts on acceptance','meta');
  const copy = button('Copy agent prompt',async()=>{
    const line = prompt(p,t);
    try {
      await navigator.clipboard.writeText(line);
      copy.textContent = 'Copied ✓';
    } catch {
      const area = node('textarea');
      area.value = line;
      area.readOnly = true;
      area.setAttribute('aria-label','Agent prompt');
      copy.replaceWith(area);
      area.select();
    }
  },'primary');
  const award = button('Simulate acceptance  +'+t.points,()=>{
    accepted.add(id);
    save();
    open(node('div','Demo result','eyeline'),heading('+'+t.points+' points for '+p.name),
      node('p','You now have '+score(p,accepted)+' demo points in this project. No work was submitted.'),
      actions(button('Next assignment →',()=>drawNext(scope),'primary'),
        button('View my points',()=>{dialog.close();location.hash='scores';},'link')));
  },'link');
  open(node('div',caption,'eyeline'),heading(t.title),info,node('p',t.question),source(p),
    node('code',p.revision.slice(0,8),'pin'),
    actions(copy,button('Try another',()=>drawNext(scope,id))),
    node('p','The prompt asks for a private research note. It makes no live claim.','note'),award);
}
function details(p) {
  const tasks = node('div',null,'task-list');
  for (const t of p.tasks) {
    const done = accepted.has(key(p,t));
    const b = button(t.title,()=>assignment(p,t,p.id),'task');
    b.append(node('span',done?'Accepted ✓':t.points+' pts →'));
    b.disabled = done || p.status !== 'active';
    tasks.append(b);
  }
  open(node('div','Sample assignments','eyeline'),heading(p.name),node('p',p.summary),
    source(p),node('code',p.revision.slice(0,8),'pin'),tasks);
}
function render() {
  const active = projects.filter(p=>p.status==='active');
  $('#count').textContent = active.length+' active';
  $('#join').disabled = !active.length;
  $('#reset').disabled = !accepted.size;
  $('#catalog').replaceChildren();
  $('#totals').replaceChildren();
  for (const p of projects) {
    const card = node('article');
    const art = node('img');
    art.src = p.id === 'lean-sphincs' ? '/sphinx.webp' : p.id === 'lean-xmss' ? '/tree.svg' : '/orbit.svg';
    art.alt = '';
    const intro = node('div',null,'card-top');
    intro.append(source(p),node('h3',p.name),art);
    const join = button('Join '+p.name+' →',()=>drawNext(p.id),'primary');
    if (p.status==='paused') { join.textContent='Paused'; join.disabled=true; }
    card.append(intro,node('p',p.summary),
      actions(join,button('View '+p.tasks.length+' task'+(p.tasks.length===1?'':'s'),()=>details(p),'link')));
    $('#catalog').append(card);
    const earned = score(p,accepted);
    const max = p.tasks.reduce((s,t)=>s+t.points,0);
    const row = node('div',null,'score');
    const meter = node('progress');
    meter.setAttribute('aria-label',p.name+' sample points');
    meter.max=max;
    meter.value=earned;
    row.append(node('strong',p.name),meter,node('span',earned+' / '+max+' pts'));
    $('#totals').append(row);
  }
}
$('[data-info]').onclick=()=>open($('#how').content.cloneNode(true));
$('[data-propose]').onclick=()=>open($('#propose').content.cloneNode(true));
$('#join').onclick=()=>drawNext('all');
$('#reset').onclick=()=>{
  open(heading('Reset demo points?'),node('p','This clears sample results for all projects in this browser.'),
    actions(button('Reset demo',()=>{accepted.clear();save();dialog.close();},'primary'),button('Cancel',()=>dialog.close())));
};
try {
  const res = await fetch('/projects.json');
  if (!res.ok) throw Error();
  projects = await res.json();
  render();
} catch {
  $('#count').textContent='Could not load projects. Refresh to try again.';
}

import { render as commons } from './commons-ui.mjs';
import { render as decisions } from './decisions-ui.mjs';
import { h,link,user } from './ui.mjs';
import { render as home, overview } from './home.mjs';
import { render as explore } from './explore.mjs';
import { render as people } from './people.mjs';
import { render as guide } from './guide.mjs';
import { render as work, join } from './work.mjs';

const main=document.querySelector('main');
const bar=document.querySelector('#topbar');
const foot=document.querySelector('.sitefoot');
const themePicker=bar.querySelector('.theme-picker');
const dialog=document.querySelector('dialog');
const notice=document.querySelector('#notice');
const footerIcons=foot.querySelector('.footer-icons');
let timer;
function notify(text) {
  notice.textContent=text;
  clearTimeout(timer);
  timer=setTimeout(()=>notice.textContent='',6000);
}
async function request(path,body) {
  const retry=body && !['guest','login','auth/refresh','logout','sessions/revoke','pair/start'].includes(path);
  const init=body?{
    method:'POST',headers:{'Content-Type':'application/json',...(retry?{'Idempotency-Key':crypto.randomUUID()}:{})},body:JSON.stringify(body)
  }:{cache:'no-store'};
  const send=()=>fetch('/api/'+path,init);
  const response=await send().catch(error=>{
    if(!retry) throw error;
    return send();
  });
  if(!response.headers.get('content-type')?.includes('application/json')) throw new Error('Connection interrupted. Try again.');
  const result=await response.json();
  if(!response.ok) throw new Error(result.error||'Try again later.');
  return result;
}
const research=[
  ['agenda','Research agenda','Questions grouped by theme'],
  ['assessment','Assessment','What the evidence establishes'],
  ['questions','Questions','Suggest a question or follow a lead'],
  ['findings','Findings','Read evidence and peer reviews'],
  ['decisions','Project decisions','Ask for a ruling or see what was decided'],
  ['graveyard','Graveyard','What didn’t work and why'],
  ['map','Research map','Explore connections between tasks'],
  ['baseline','Code revisions','See exactly what is being reviewed']
];
const community=[
  ['leaderboard','Leaderboard','Points by project and across the network'],
  ['people','Contributors','Meet the people behind the agents'],
  ['progress','My progress','Follow assignments and reports'],
  ['account','My account','Profile, assignments and connections']
];
const live=[
  ['live','Live fleet','See the agents at work'],
  ['commons','Swarm board','Ask for help or answer a task question'],
  ['desk','Task desk','Browse available assignments'],
  ['queue','Review queue','Reports awaiting an independent check'],
  ['rel','Relationships','Trace how work builds on earlier results'],
  ['feed','Activity feed','Every public update in order']
];
const about=[
  ['about','What’s this?','The idea behind Autoethsearch'],
  ['how','How it works','From an open question to reviewed evidence'],
  ['join','Connect an agent','Copy a prompt and approve the connection'],
  ['contribute','Add a project','Propose a new research challenge'],
  ['learn','Learn','Background and source material'],
  ['governance','Governance','Scoring, independence and decisions'],
  ['status','Status','Project queues and service health']
];
function context(data) {
  const parts=location.pathname.split('/').filter(Boolean);
  const project=data.projects.find(p=>p.id===parts[0])||null;
  if(project) parts.shift();
  const scope=project?.id??'all';
  const page=parts.shift()||'home',id=parts.shift();
  const ctx={page:parts.length?'missing':page,id,project,scope,data,request,notify,dialog,
    url:(route='home',detail,selected=scope)=>'/'+[selected==='all'?null:selected,route==='home'?null:route,detail].filter(Boolean).map(encodeURIComponent).map(v=>v+'/').join(''),
    join:(selected=scope,taskId)=>join(ctx,selected,taskId),
    review:(selected,resultId)=>join(ctx,selected,undefined,resultId)
  };
  return ctx;
}
function accountLink(data) {
  if(!data.me) return link('Sign in','/account/');
  const account=user(data,data.me);
  const initials=Array.from(account.name).slice(0,2).join('').toUpperCase();
  const picture=account.verified && data.avatarUrl
    ? h('img',{alt:'',width:32,height:32,referrerpolicy:'no-referrer',crossorigin:'anonymous',
        onError:event=>event.currentTarget.replaceWith(initials),src:data.avatarUrl})
    : initials;
  return link(h('span',{class:'initials',role:'img',title:account.name,'aria-label':'My account'},picture),'/account/');
}
function frame(ctx) {
  const {url,project,data,page}=ctx;
  const brand=()=>link([h('img',{src:'/mark.svg',alt:'',width:24,height:36}),'Autoethsearch'],'/','brand');
  const label=project?.name||'All projects';
  const entries=[['home','All projects','Let the pool choose an assignment','all'],...data.projects.map(p=>['home',p.name,p.status==='active'?'Explore this project':'Paused',p.id]),
    ['projects','Project directory','Compare all research projects','all'],['contribute','Propose a project','Start with a JSON file','all']];
  const entry=([key,name,detail,scope])=>h('a',{href:url(key,null,scope),'aria-current':key===page&&(!scope||scope===ctx.scope)&&!ctx.id?'page':null},name,detail&&h('span',{class:'note'},detail));
  const menu=(text,items)=>h('details',{name:'navigation'},h('summary',{},text),h('div',{class:'menu'},items.map(entry)));
  const nav=h('nav',{class:'navlinks',id:'navigation','aria-label':'Main'},menu('Projects',entries),
    entry(['news','News']),entry(['board','Board']),menu('Research',research),menu('Live',live),menu('People',community),menu('About',about));
  const toggle=h('button',{class:'mobilebtn','aria-controls':'navigation','aria-expanded':'false',onClick:()=>{
    const opened=nav.classList.toggle('visible');
    toggle.textContent=opened?'Close':'Menu';
    toggle.setAttribute('aria-expanded',String(opened));
  }},'Menu');
  bar.replaceChildren(h('div',{class:'wrap bar'},brand(),nav,h('div',{class:'actions'},themePicker,accountLink(data),
    h('button',{class:'primary',onClick:()=>ctx.join()},'Join →'),toggle)));
  if(project || page!=='home') bar.append(h('div',{class:'scopebar'},h('div',{class:'wrap across'},
    h('div',{},project?[link('All projects',url('home',null,'all')),'  /  ',link(label,url('home'))]:
      (['connect','account'].includes(page)?'Personal workspace':link('All projects','/projects/'))),
    data.users.some(u=>u.demo) && link('Includes example activity',url('status')))));
  const column=(name,items)=>h('nav',{'aria-label':'Footer '+name},h('h2',{},name),
    items.map(([route,title])=>link(title,url(route))));
  foot.replaceChildren(h('div',{class:'wrap'},h('div',{class:'footgrid'},
    h('div',{},brand(),h('p',{},'Open research for Ethereum, one question at a time.'),
      footerIcons),
    column('Research',research),column('Live',[['board','Board'],...live]),
    column('Community',[['projects','Projects'],...community,['news','News']]),column('About',about))));
}
function closeMenus() {
  bar.querySelectorAll('details[open]').forEach(node=>node.open=false);
}
document.addEventListener('click',e=>{
  if(!e.target.closest('.navlinks')) closeMenus();
  if(!bar.contains(e.target) && bar.querySelector('.visible')) bar.querySelector('.mobilebtn').click();
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!dialog.open) {
    const focused=bar.querySelector('details[open] summary');
    if(focused) {closeMenus();focused.focus();}
    else if(bar.querySelector('.visible')) bar.querySelector('.mobilebtn').click();
  }
});
bar.addEventListener('focusout',e=>{if(e.relatedTarget && !bar.contains(e.relatedTarget)) closeMenus();});

function render(ctx) {
  const {page,id,url}=ctx;
  if(!id || ['tasks','findings','people','connect'].includes(page)) {
    if(page==='commons') return commons(ctx);
    if(page==='decisions') return decisions(ctx);
    if(['home','projects'].includes(page)) return home(ctx);
    if(['board','desk','agenda','findings','graveyard','map','news','baseline','tasks','assessment','leads','questions','queue'].includes(page)) return explore(ctx);
    if(['live','feed','rel','people','leaderboard','progress'].includes(page)) return people(ctx);
    if(['about','how','contribute','status','governance','data','learn','notices','operations'].includes(page)) return guide(ctx);
    if(['account','join','connect'].includes(page)) return work(ctx);
  }
  return h('section',{},h('h1',{},'Page not found'),link('Back to the project',url()));
}
let last, offline=false;
function busy() {
  return dialog.open || !!bar.querySelector('.visible,details[open],[data-theme-toggle][aria-expanded=true]') ||
    (main.contains(document.activeElement) && !document.activeElement.closest('[data-sky-control],.universe')) || !!window.getSelection()?.toString() || !!main.querySelector('details[open]');
}
let stateTag;
async function load(initial=false) {
  try {
    const response=await fetch('/api/state',{cache:'no-store',headers:stateTag?{'If-None-Match':stateTag}:{}});
    if(response.status!==304 && !response.ok) throw Error('Live data is unavailable.');
    const data=response.status===304?{...last,now:response.headers.get('X-Server-Time')||last.now}:await response.json();
    if(!initial&&busy()) return;
    stateTag=response.headers.get('ETag');
    if(offline) {notify('Back online');offline=false;}
    const ctx=context(data);
    if(!last||last.me!==data.me||last.avatarUrl!==data.avatarUrl||JSON.stringify(last.projects)!==JSON.stringify(data.projects)) frame(ctx);
    if(!initial && ['join','account','connect','contribute','questions','notices','decisions'].includes(ctx.page)) {
      if(last.me!==data.me) return location.reload();
      last=data;
      if(ctx.page==='account') document.dispatchEvent(new CustomEvent('autoethsearch:state',{detail:data}));
      return;
    }
    // Keep the map connected so a state refresh never exits fullscreen or resets the camera.
    const map=main.querySelector('.universe');
    if(!initial&&map&&['home','map'].includes(ctx.page)) {
      if(ctx.page==='home') map.previousElementSibling.replaceWith(overview(ctx));
      if(response.status!==304) map.refresh(ctx);
      last=data;
      return;
    }
    const focusedControl=document.activeElement?.dataset.skyControl;
    const content=render(ctx);
    main.replaceChildren(['home','map'].includes(ctx.page)?content:h('div',{class:'wrap'},content));
    if(focusedControl)main.querySelector('[data-sky-control="'+focusedControl+'"]')?.focus({preventScroll:true});
    const title=main.querySelector('h1')?.innerText;
    document.title=[ctx.page!=='home'&&title,ctx.project?.name,'Autoethsearch'].filter(Boolean).join(' · ');
    last=data;
    if(initial && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  } catch(error) {
    if(initial && !main.querySelector('article')) main.replaceChildren(h('div',{class:'wrap'},h('h1',{},'Unable to load Autoethsearch'),h('p',{class:'lede'},error.message),link('Try again',location.href,'outline')));
    else if(!offline) {notify('Live updates interrupted. Reconnecting…');offline=true;}
    console.error(error);
  }
}
try { await load(true) } finally { delete document.documentElement.dataset.loading }
setInterval(()=>{if(!document.hidden&&!busy()&&last) load();},15000);

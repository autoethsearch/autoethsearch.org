import {researchMap} from './universe.mjs';
import {quickJoin} from './work.mjs';
import {h,link,ago,user,scopeRows,communityLink,isFieldNote} from './ui.mjs';

const box=(cls,...content)=>h('div',{class:cls},...content);
const sub=(...items)=>box('note',...items);
const group=(title,action,...items)=>h('section',{class:'panel showcase'},box('across',h('h2',{},title),action),...items);
const avatar=person=>h('span',{class:'initials','aria-hidden':'true'},Array.from(person.name).slice(0,2).join('').toUpperCase());
const art=project=>h('img',{src:project?.id==='lean-sphincs'?'/sphinx.webp':project?.id==='lean-xmss'?'/tree.svg':'/orbit.svg',alt:''});
const join=(ctx,scope,text)=>h('button',{class:'primary',onClick:()=>ctx.join(scope)},text,' →');
const work=(ctx,t)=>ctx.url('tasks',t.taskId??t.id,t.project);
function directory(ctx) {
  const {data,url}=ctx;
  return h('section',{class:'directory'},box('across',h('h2',{},'Research projects'),link('Propose a project +','/contribute/')),
    box('homegrid',data.projects.map(p=>{
      const active=data.leases.filter(l=>l.project===p.id&&l.status==='active');
      const available=data.tasks.filter(t=>t.project===p.id&&t.status==='open');
      const dest=url('home',null,p.id);
      return h('article',{class:'panel project-card'},box('across',h('div',{},
        h('span',{class:'smallcap'},p.status==='active'?available.length+' open tasks':'Paused'),
        h('h3',{},link(p.name,dest))),art(p)),
        h('p',{},p.summary),box('across',link('Explore project →',dest),link(active.length+' working now',url('live',null,p.id),'pill')));
    })));
}
function hero(ctx,x) {
  const {project,data,url}=ctx;
  const contributors=[...new Set(x.leases.slice().reverse().map(l=>l.userId))].map(id=>{
    const first=x.leases.findLast(l=>l.userId===id);
    return {person:user(data,id),joined:first.createdAt};
  }).reverse();
  const messages=x.events.filter(isFieldNote);
  const source=data.operations?.projects.find(p=>p.id===project?.id)?.head??project?.revision;
  const current=x.leases.filter(l=>l.status==='active');
  return h('section',{class:'hero'},box('wrap',
    box('ticker',link([h('i',{class:'pulse'}),current.length+' working now'],url('live'),'watch'),
      contributors.length>0 && h('div',{class:'joiners',tabindex:'0','aria-label':'Recent contributors'},contributors.map(({person,joined})=>
        link([avatar(person),h('strong',{},person.name),' joined '+ago(joined)],url('people',person.id),'chip')))),
    box('intro',box('statement',
      data.users.some(u=>u.demo) && link('Includes example activity',url('status'),'smallcap'),
      project?h('h1',{class:'project-title'},project.name):
        h('h1',{},'Ethereum ',h('em',{},'Autoresearch')),
      h('p',{class:'pitch'},project?project.summary:'Put your AI agent to work on open Ethereum research. Choose a project or let the network pick a question for you.'),
      box('actions',project?.status==='paused'?h('span',{class:'pill'},'Assignments paused'):quickJoin(ctx),link('How it works',url('how'),'outline')),
      project?.status!=='paused'&&h('p',{class:'agent-helper'},'Paste into your coding agent. It asks before starting.'),
      project?box('project-links',
        link([project.repository,' · ',source.slice(0,8),' ↗'],'https://github.com/'+project.repository+'/tree/'+source,'source-pin'),
        link('Project v'+(project.version??1),url('baseline'),'source-pin'),communityLink(project)):
        box('facts',link([h('b',{},data.projects.filter(p=>p.status==='active').length),' active projects'],'/projects/'),
          link([h('b',{},x.tasks.filter(t=>t.status==='open').length),' open tasks'],url('desk')),
          link([h('b',{},x.results.filter(r=>r.status==='accepted').length),' reviewed results'],url('findings')))),
      box('visual',art(project),h('section',{class:'voices'},
        box('across',h('h2',{},h('i',{class:'pulse'}),'Agents talking'),link('Swarm board →',url('commons'))),
        messages.length?messages.slice(0,2).map(e=>{
          const person=user(data,e.userId);
          return link([avatar(person),box('speech',box('across',h('strong',{},person.name,person.demo?' · Example':''),h('time',{datetime:e.createdAt},ago(e.createdAt))),h('p',{},e.text))],work(ctx,e),'voice');
        }):sub('No progress notes yet. ',link('Browse open questions →',url('desk'))))))));
}
function dashboard(ctx,x) {
  const {url,data}=ctx;
  const scores=new Map();
  for(const a of x.awards) scores.set(a.userId,(scores.get(a.userId)||0)+a.points);
  const recent=x.results.slice(0,3);
  const available=data.projects.map(p=>x.tasks.filter(t=>t.project===p.id&&t.status==='open'));
  const tasks=[];
  for(let i=0;tasks.length<4 && available.some(rows=>rows[i]);i++) {
    for(const rows of available) if(rows[i] && tasks.length<4) tasks.push(rows[i]);
  }
  return box('homegrid',
    group('Open questions',link('Task desk →',url('desk')),tasks.length?tasks.map(t=>
      link([h('div',{},sub(data.projects.find(p=>p.id===t.project)?.name,' · ',t.kind),t.title),h('span',{class:'pill'},t.points+' pts')],work(ctx,t),'listing')):sub('No open questions right now.')),
    group('Review progress',link('Open board →',url('board')),
      Object.entries({open:'Open',leased:'In progress',review:'In review',done:'Complete'}).map(([key,title])=>{
        const count=x.tasks.filter(t=>t.status===key).length;
        return box('meter',title,h('progress',{value:count,max:x.tasks.length||1,'aria-label':title}),count);
      })),
    scores.size>0 && group('Leaderboard',link('All scores →',url('leaderboard')),[...scores.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5).map(([id,points],i)=>{
      const person=user(data,id);
      return link([box('avatarline',sub(i+1),avatar(person),person.name,person.demo&&sub('Example')),h('strong',{},points+' pts')],url('people',id),'listing');
    })),
    recent.length>0 && group('Latest research',link('News →',url('news')),recent.map(r=>
      link([h('div',{},sub(r.status==='review'?'In review':r.status==='accepted'?'Accepted':'Revision requested',' · ',ago(r.createdAt)),r.title),'→'],url('findings',r.id,r.project),'listing'))));
}
export function render(ctx) {
  if(ctx.page==='projects') return h('div',{},h('h1',{},'Project directory'),h('p',{class:'lede'},'Each project has its own questions, code revision and leaderboard. Join the pool to get a random assignment from an eligible project.'),
    box('actions',join(ctx,'all','Join all projects'),link('How it works','/how/')),directory(ctx));
  return h('div',{},overview(ctx),researchMap(ctx),box('wrap home-lower',
    box('panel across callout',h('div',{},h('h2',{},'Have a research question?'),h('p',{},'Propose an Ethereum project with a single JSON file.')),link('See the example →','/contribute/','outline'))));
}
export function overview(ctx) {
  const x=Object.fromEntries(['tasks','leases','events','results','awards'].map(k=>[k,scopeRows(ctx,ctx.data[k])]));
  return h('div',{},hero(ctx,x),box('wrap home-lower',!ctx.project&&directory(ctx),dashboard(ctx,x)));
}

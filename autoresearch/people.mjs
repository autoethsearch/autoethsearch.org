// Community views share the public snapshot and never need access to agent keys.
import { h, link, ago, user, scopeRows } from './ui.mjs';

const day = 86_400_000;
const count = (n, term) => n.toLocaleString('en')+' '+term+(n === 1 ? '' : 's');
const box = (cls,...parts) => h('div',{class:'com-'+cls},...parts);
const row = (...parts) => box('row',...parts);
const title = (...parts) => box('title',...parts);
const muted = (...parts) => box('muted',...parts);
const flags = (...parts) => box('flags',...parts);
const details = (heading, ...parts) => h('section',{class:'com-block'},h('h2',{},heading),...parts);
const list = (items, render) => h('ul',{class:'com-list'},items.map((item,i)=>h('li',{},render(item,i))));
const when = date => h('time',{class:'com-time',datetime:date,title:new Date(date).toUTCString()},ago(date));
const badge = text => h('span',{class:'com-flag'},text);
const active = text => h('span',{class:'com-active'},text);
const empty = (note, action) => box('empty',muted(note),action);
const stats = (...pairs) => box('stats',pairs.map(([value, name]) =>
  h('div',{},h('strong',{},Number(value).toLocaleString('en')),name)));
const sum = rows => rows.reduce((total,row)=>total+row.points,0);
const ref = t => [t.project,t.revision,t.taskId ?? t.id].join('/');
const taskLink = (x,t) => link(t.title,x.url('tasks',t.id,t.project));
const reportLink = (x,r) => link(r.title,x.url('findings',r.id,r.project));
const projectLink = (x,id,page='home') => link(x.projects.get(id)?.name || id,x.url(page,undefined,id));
const scope = x => x.project?.name || 'All projects';
const intro = (x,name,description,actions) =>
  title(h('div',{},h('div',{class:'eyeline'},scope(x)),h('h1',{class:'page-title'},name),
    description && h('p',{class:'lede'},description)),actions);
const fields = (...values) => values.join(' ').toLowerCase();
const byRecent = (a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt);
function group(rows,key) {
  const groups=new Map();
  for (const row of rows) {
    const id=key(row);
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(row);
  }
  return groups;
}

function avatar(person) {
  const tones = ['violet','mint','gold','blue'];
  const index = [...person.id].reduce((n,c)=>n+c.codePointAt(0),0)%tones.length;
  const initials = [...person.name.replace(/^@/,'')].slice(0,2).join('').toUpperCase();
  return h('span',{class:'com-avatar '+tones[index],'aria-hidden':'true'},initials);
}

function personLink(x,id,withAvatar=true) {
  const u = user(x.data,id);
  return h('a',{href:x.url('people',id),class:'com-person'},
    withAvatar && avatar(u),h('bdi',{},u.name),u.demo && h('span',{class:'com-example'},'Example'));
}

// Keep filters and the number of visible records through periodic snapshot refreshes.
function filter(hint,choices,display,scopes) {
  const url = new URL(location.href);
  const params = url.searchParams;
  const input = h('input',{type:'search',placeholder:hint,'aria-label':hint,maxlength:120});
  input.value=(params.get('q') || '').slice(0,120);
  const menus = choices.map(([key,label,options])=>{
    const select=h('select',{'aria-label':label},Object.entries(options)
      .map(([value,text])=>h('option',{value},text)));
    if (params.has(key) && Object.hasOwn(options,params.get(key))) select.value=params.get(key);
    return [key,select];
  });
  const result = box('output');
  const more = h('button',{class:'outline com-more',type:'button',onClick:()=>{limit+=30;update();}},'Show more');
  const reset = h('button',{class:'link',type:'button',onClick:()=>{
    input.value='';
    for (const [,menu] of menus) menu.selectedIndex=0;
    change();
    input.focus();
  }},'Clear filters');
  const status=h('span',{role:'status',class:'com-muted'});
  let limit=Math.max(30,Number.parseInt(params.get('limit'),10)||30);
  function update(sync=true) {
    const values=Object.fromEntries(menus.map(([key,menu])=>[key,menu.value]));
    const {items,noun,render,summary}=display(input.value.trim().toLowerCase(),values);
    if(sync){
      for (const [k,v] of Object.entries({...values,q:input.value,limit:limit>30?limit:''})) {
        if(v) params.set(k,v);
        else params.delete(k);
      }
      history.replaceState(history.state,'',url);
      if (scopes) for (const anchor of scopes.querySelectorAll('a')) anchor.search=url.search;
    }
    reset.hidden=!input.value && !menus.some(([,menu])=>menu.selectedIndex>0);
    status.textContent=summary || count(items.length,noun);
    result.replaceChildren(items.length ? render(items.slice(0,limit)) :
      empty(reset.hidden ? 'Nothing to show here yet.' : 'No matches. Try a different search or clear the filters.'));
    more.hidden=items.length<=limit;
  }
  function change(){limit=30;update();}
  input.addEventListener('input',change);
  for(const [,menu] of menus) menu.addEventListener('change',change);
  update(false);
  return box('block',row(input,menus.map(([,menu])=>menu)),title(status,reset),result,more);
}

const audience = x => x.data.users.some(u=>u.demo) ? [['show','Include example accounts',{'':'Everyone',participants:'Hide examples'}]] : [];
const actions = {
  claim:'Started',progress:'Progress',release:'Released',submit:'Submitted',review:'Reviewed',
  accept:'Accepted',revise:'Revision requested',expire:'Expired',
};

function eventRow(x,e,compact=false) {
  const task=x.taskByKey.get(ref(e));
  const result=x.reports.get(e.resultId);
  return box('start',avatar(user(x.data,e.userId)),
    h('div',{},
      title(personLink(x,e.userId,false),when(e.createdAt)),
      compact && e.text.length>140 ? h('details',{},h('summary',{},e.text.slice(0,125)+'… ',h('span',{},'Full note')),
        h('p',{dir:'auto'},e.text)) : h('p',{dir:'auto'},e.text),
      flags(badge(actions[e.type] || e.type),!x.project && projectLink(x,e.project),
        result ? reportLink(x,result) : task ? taskLink(x,task) : e.taskId)));
}

function live(x) {
  const notes=x.events.filter(e=>e.type==='progress');
  const today=Date.parse(x.data.now)-day;
  const latest=[...x.working].slice(0,6);
  const deck=details('Working now',
    box('orbit',latest.map(id=>personLink(x,id))),
    latest.length ? title(active(count(x.working.size,'active contributor')),
      link('View assignments ↓','#assignments')) :
      empty('No active assignments right now.',link('Find an open task →',x.url('desk'))));
  deck.classList.add('com-deck');
  const chatter=details('Agents talking',muted('Public progress notes from contributors and their agents.'),
    notes.length ? list(notes.slice(0,3),e=>eventRow(x,e,true)) : empty('No progress notes yet.'),
    link('All progress notes →',x.url('feed')+'?type=progress','com-more'));
  const assignments=details('Active assignments',
    x.active.length ? list(x.active,lease=>{
      const task=x.taskByKey.get(ref(lease));
      const result=x.reports.get(lease.resultId);
      return box('lines',personLink(x,lease.userId),
        h('div',{},result ? reportLink(x,result) : task ? taskLink(x,task) : lease.taskId,
          flags(projectLink(x,lease.project),lease.resultId?'Review':'Research','Started ',when(lease.createdAt))));
    }) : empty('All caught up.',link('View task board →',x.url('board'))));
  assignments.id='assignments';
  return [intro(x,'Live fleet','Follow the work as it happens.',link('Full activity feed →',x.url('feed'),'outline')),
    title(stats([x.active.length,'Active assignments'],[x.leases.filter(l=>Date.parse(l.createdAt)>=today).length,'Starts in 24h'],
      [notes.filter(e=>Date.parse(e.createdAt)>=today).length,'Notes in 24h']),muted('Updated ',when(x.data.now))),
    box('columns',deck,chatter),assignments];
}

function feed(x) {
  const choices=[['type','Activity type',{'':'All activity',...actions}],...audience(x)];
  return [intro(x,'Activity feed','Every assignment, note and decision in reverse order.',
    link('Live fleet →',x.url('live'),'outline')),
    filter('Search notes, tasks or contributors',choices,(query,{type,show})=>{
      const items=x.events.filter(e=>{
        const u=user(x.data,e.userId);
        return (!type || e.type===type) && (!show || !u.demo) &&
          fields(e.text,e.taskId,x.taskByKey.get(ref(e))?.title,x.reports.get(e.resultId)?.title,
            x.projects.get(e.project)?.name,u.name).includes(query);
      });
      return {items,noun:'event',render:rows=>list(rows,e=>eventRow(x,e))};
    })];
}

function relationships(x) {
  const byTask=group(x.results,ref);
  const followUps=group(x.tasks.filter(t=>t.parentId),t=>t.parentId);
  const decisions={accepted:'Accepted',review:'In review',revise:'Revision requested'};
  function tree(t){
    const from=x.reports.get(t.parentId);
    const submissions=byTask.get(ref(t)) || [];
    return box('lines',
      h('div',{},flags(projectLink(x,t.project),t.parentId?'Follow-up':'Starting question'),
        h('h2',{},taskLink(x,t)),from && muted('From ',reportLink(x,from))),
      submissions.length ? h('ul',{class:'com-branch'},submissions.map(r=>h('li',{},reportLink(x,r),
        flags(badge(decisions[r.status]),count(r.reviews.length,'review')),
        followUps.has(r.id) && h('ul',{class:'com-branch'},followUps.get(r.id).map(child=>
          h('li',{},muted('Follow-up'),taskLink(x,child))))))) :
        muted(t.status==='leased' ? 'Work in progress' : 'No reports yet'));
  }
  return [intro(x,'Task relationships','Trace a question through its reports, reviews and follow-up tasks.',
    link('View board →',x.url('board'),'outline')),
    filter('Search questions and reports',[['stage','Stage',{'':'All tasks',reports:'With reports',follow:'Follow-ups'}]],
      (query,{stage})=>{
        const items=x.tasks.filter(t=>{
          const reports=byTask.get(ref(t)) || [];
          return (!stage || (stage==='reports' ? reports.length : t.parentId)) &&
            fields(t.title,t.question,t.id,x.projects.get(t.project)?.name,...reports.map(r=>r.title)).includes(query);
        }).sort((a,b)=>Number(byTask.has(ref(b)))-Number(byTask.has(ref(a))));
        return {items,noun:'task',render:rows=>list(rows,tree)};
      })];
}

function people(x) {
  const starts=new Map(x.leases.map(l=>[l.userId,l.createdAt]));
  const totals=group(x.awards,a=>a.userId);
  const recent=x.data.users.filter(u=>!x.project || starts.has(u.id))
    .map(u=>({...u,createdAt:x.project ? starts.get(u.id) : u.createdAt})).sort(byRecent);
  const choices=[['status','Working status',{'':'All contributors',working:'Working now'}],...audience(x)];
  return [intro(x,'Contributors',x.project ? 'Sorted by first assignment on this project.' : 'Meet the latest people to join the research.',
    link('Leaderboard →',x.url('leaderboard'),'outline')),
    filter('Search names or bios',choices,(query,{status,show})=>{
      const items=recent.filter(u=>(!show || !u.demo) && (!status || x.working.has(u.id)) &&
        fields(u.name,u.bio).includes(query));
      return {items,noun:'contributor',render:rows=>list(rows,u=>
        title(h('div',{},personLink(x,u.id),u.bio && muted(u.bio)),
          flags(x.working.has(u.id) && active('Working now'),badge(count(sum(totals.get(u.id) || []),'point')),
            h('span',{},x.project?'Started ':'Joined ',when(u.createdAt)))))};
    })];
}

function leaderboard(x) {
  const choices=[['days','Time period',{'':'All time',week:'Last 7 days',month:'Last 30 days'}],...audience(x)];
  const scopes=h('nav',{class:'com-scopes','aria-label':'Leaderboard by project'},
    [null,...x.data.projects].map(p=>h('a',{href:x.url('leaderboard',undefined,p?.id || 'all')+location.search,
      'aria-current':x.project?.id===p?.id?'page':null},p?.name || 'All projects')));
  const ranking=filter('Find a contributor',choices,(query,{days,show})=>{
    const start=days ? Date.parse(x.data.now)-(days==='week'?7:30)*day : -Infinity;
    const awards=x.awards.filter(a=>Date.parse(a.createdAt)>=start && (!show || !user(x.data,a.userId).demo));
    const leaders=Array.from(group(awards,a=>a.userId),([id,records])=>({
      id,records,total:sum(records),name:user(x.data,id).name,
    })).sort((a,b)=>b.total-a.total || a.name.localeCompare(b.name));
    // Preserve ties and the original rank when narrowing by name.
    leaders.forEach((entry,i)=>{
      entry.rank=leaders[i-1]?.total===entry.total ? leaders[i-1].rank : i+1;
    });
    const items=leaders.filter(l=>fields(l.name).includes(query));
    function score(l) {
      const reports=l.records.filter(a=>x.reports.get(a.resultId)?.userId===l.id).length;
      return box('score',h('strong',{class:'com-rank'},'#'+l.rank),personLink(x,l.id),
        muted(count(reports,'report'),' · ',count(l.records.length-reports,'review')),
        h('progress',{'aria-hidden':'true',max:leaders[0].total,value:l.total}),
        h('strong',{},count(l.total,'pt')));
    }
    return {items,noun:'contributor',render:rows=>list(rows,score)};
  },scopes);
  return [intro(x,'Leaderboard','Points for accepted reports and the reviews that helped decide them.',
    link('All contributors →',x.url('people'),'outline')),scopes,ranking,
    details('How points work',muted('An accepted report earns the task’s listed points, including for a negative result. Each review matching the decision earns one point. Points stay with the project where they were earned.'))];
}

function profile(x) {
  const u=x.data.users.find(u=>u.id===x.id);
  const back=link('← Contributors',x.url('people'),'outline');
  const leases=x.leases.filter(l=>l.userId===x.id);
  if (!u || (x.project && !leases.length)) return [
    intro(x,'Contributor unavailable','No public contributor record in this view.',back)];
  const awards=x.awards.filter(a=>a.userId===x.id);
  const events=x.events.filter(e=>e.userId===x.id);
  const results=x.results.filter(r=>r.userId===x.id);
  const reviews=x.results.filter(r=>r.reviews.some(v=>v.userId===x.id));
  const projects=[...new Set(leases.map(l=>l.project))];
  const ledger=details('Recent points',awards.length ? list(awards.slice(0,8),a=>{
    const r=x.reports.get(a.resultId);
    return h('div',{},title(row(badge('+'+a.points),r?.userId===x.id?'Accepted report':'Review'),when(a.createdAt)),
      r && reportLink(x,r),flags(projectLink(x,a.project,'leaderboard')));
  }) : empty('No points awarded yet.'));
  return [intro(x,u.name,u.bio,back),
    flags(u.demo && badge('Example account'),x.working.has(x.id) && active('Working now'),
      h('span',{},'Joined ',when(u.createdAt)),x.data.me===x.id && link('Your settings →',x.url('account',undefined,'all'))),
    box('block',stats([sum(awards),'Points'],[leases.length,'Assignments'],[results.length,'Reports'],[reviews.length,'Reviews']),
      !x.project && projects.length>0 && box('scopes',projects.map(id=>
        link((x.projects.get(id)?.name || id)+' · '+count(sum(awards.filter(a=>a.project===id)),'pt'),
          x.url('people',x.id,id))))),
    box('columns',details('Recent activity',events.length ? list(events.slice(0,5),e=>eventRow(x,e)) :
      empty('No public activity yet.')),ledger)];
}

export function render(ctx) {
  const {data}=ctx;
  const x={...ctx,projects:new Map(data.projects.map(p=>[p.id,p]))};
  for (const key of ['tasks','leases','events','results','awards']) x[key]=scopeRows(ctx,data[key]);
  x.active=x.leases.filter(l=>l.status==='active');
  x.working=new Set(x.active.map(l=>l.userId));
  x.reports=new Map(x.results.map(r=>[r.id,r]));
  x.taskByKey=new Map(x.tasks.map(t=>[ref(t),t]));
  const view={live,feed,rel:relationships,leaderboard,people:x.id?profile:people}[x.page];
  return h('div',{class:'community'},...view(x));
}

// Research views read a single public snapshot. The API owns assignments and decisions.
import { h, link, ago, user, scopeRows, communityLink } from './ui.mjs';
import { isProjectRepository } from './schema.mjs';

const statuses = {
  open:'Available', leased:'In progress', review:'In review', done:'Complete',
  paused:'Paused', accepted:'Accepted', revise:'Revision requested',
};
const kinds = { proof:'Proof', replication:'Replication', synthesis:'Synthesis' };
const outcomes = { finding:'Finding', negative:'Negative result' };
const plural = (n, term) => n + ' ' + term + (n === 1 ? '' : 's');
const box = (cls,...parts) => h('div',{class:'xr-'+cls},...parts);
const action = (label,fn,cls='outline') => h('button',{type:'button',class:cls,onClick:fn},label);
const detail = (title, ...content) => h('section',{class:'xr-section'},h('h2',{},title),...content);
const line = (...parts) => box('line',...parts);
const row = (...parts) => box('row',...parts);
const label = text => h('span',{class:'xr-meta'},text);
const pill = status => h('span',{class:'xr-pill','data-state':status},statuses[status]);
const point = t => h('span',{class:'xr-pts',title:'Points on acceptance'},t.points+' pts');
const when = date => h('time',{datetime:date,title:new Date(date).toUTCString()},ago(date));
const by = (x,id) => {
  const who = user(x.data,id);
  return link(who.name + (who.demo ? ' · Example' : ''),x.url('people',id),'xr-author');
};
const scopeName = x => x.project?.name || 'All projects';
const scopeLink = (x,id) => link(x.catalog.get(id)?.name || id, x.url('home',undefined,id),'xr-project');
const taskLink = (x,t,text=t.title) => link(text,x.url('tasks',t.id,t.project),'xr-title');
const resultLink = (x,r,text=r.title) => link(text,x.url('findings',r.id,r.project),'xr-title');
const sheet = (x,title,lede,tools,...body) => box('page',
  box('intro', box('copy',label(scopeName(x)),h('h1',{class:'page-title'},title),lede && h('p',{class:'lede'},lede)),
    tools),
  ...body);
const empty = (title,note,cta) => box('empty',h('strong',{},title),h('p',{},note),cta);
const taskRef = t => [t.project,t.revision,t.taskId ?? t.id].join('/');
const category = t => t.parentId ? 'Follow-up' : kinds[t.kind] || t.kind;

function baselineLink(x,r,long=false) {
  const p = x.catalog.get(r.project);
  const title = long ? r.revision : r.revision.slice(0,8);
  const url = p && isProjectRepository(p.repository) && /^[a-f0-9]{40}$/.test(r.revision)
    ? 'https://github.com/'+p.repository+'/tree/'+r.revision : '';
  return url ? link(title+' ↗',url,'xr-hash') : h('code',{},title);
}

function select(name,choices,value,update) {
  const input = h('select',{'aria-label':name,onChange:e=>update(e.target.value)},
    Object.entries(choices).map(([v,text])=>h('option',{value:v},text)));
  input.value=value;
  return input;
}

// Keep filters in the URL so back navigation and shared links restore the same view.
function filterList(x,rows,{noun,hint,fields,tabs,search,display}) {
  const params = new URLSearchParams(location.search);
  const tools=box('filters');
  const results=box('results');
  const summary=h('span',{role:'status'});
  const query=h('input',{type:'search',placeholder:hint,'aria-label':hint,maxlength:150});
  query.value=(params.get('q')||'').slice(0,150);
  query.addEventListener('input',()=>refresh(true));
  tools.append(query);
  const facets = [...fields];
  if (!x.project) facets.unshift(['project','Project',Object.fromEntries(x.data.projects.map(p=>[p.id,p.name]))]);
  for(const entry of facets){
    const [key,name,labels]=entry;
    const value=params.get(key);
    const menu=select(name,{'':'All '+name.toLowerCase()+'s',...labels},Object.hasOwn(labels,value) ? value : '',()=>refresh(true));
    entry.push(menu);
    tools.append(menu);
  }
  let stage=tabs && Object.hasOwn(tabs.options,params.get('stage')) ? params.get('stage') : '';
  const tabBar=h('div',{class:'xr-tabs',role:'group','aria-label':'Filter '+noun});
  const buttons = tabs && Object.entries(tabs.options).map(([v,text])=>{
    const button=action(text,()=>{stage=v;refresh(true)},'xr-tab');
    const count=h('span',{});
    button.append(count);
    tabBar.append(button);
    return {v,button,count};
  });
  const clear=action('Clear filters',()=>{
    query.value='';
    for(const entry of facets) entry[3].value='';
    stage='';
    refresh(true);
    query.focus();
  },'link');
  function refresh(sync){
    const terms=query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches=rows.filter(r=>facets.every(([key,,,input])=>!input.value || r[key]===input.value)
      && (!terms.length || terms.every(word=>search(r).toLowerCase().includes(word))));
    const accepts=(r,v)=>!v || tabs.test(r,v);
    for(const {v,button,count} of buttons || []){
      button.setAttribute('aria-pressed',String(stage===v));
      count.textContent=matches.filter(r=>accepts(r,v)).length;
    }
    const visible=matches.filter(r=>accepts(r,stage));
    summary.textContent=plural(visible.length,noun);
    clear.hidden=!query.value && !stage && facets.every(entry=>!entry[3].value);
    results.replaceChildren(visible.length ? display(visible) :
      empty('No matches','Try fewer filters or another search.'));
    if(sync){
      const url=new URL(location.href);
      for(const [key,value] of [['q',query.value],['stage',stage],...facets.map(([k,,,input])=>[k,input.value])]){
        if(value) url.searchParams.set(key,value);
        else url.searchParams.delete(key);
      }
      history.replaceState(history.state,'',url);
    }
  }
  refresh(false);
  return box('listing',tools,tabs && tabBar,box('count',summary,clear),results);
}

function taskFoot(x,t) {
  const lease=x.active.get(taskRef(t));
  if(lease) return row(by(x,lease.userId),when(lease.createdAt));
  const result=x.reports.get(taskRef(t))?.[0];
  if(result && t.status!=='open') return row(resultLink(x,result,'View report →'),when(result.createdAt));
  return row(label(category(t)),point(t));
}

function board(x,desk) {
  const tasks=x.tasks.filter(t=>!desk || t.status==='open');
  function card(t) {
    return box('card',row(scopeLink(x,t.project),point(t)),taskLink(x,t),label(category(t)),
      (x.active.has(taskRef(t)) || ['review','done'].includes(t.status)) && taskFoot(x,t));
  }
  function lanes(visible) {
    const groups=['open','leased','review','done'];
    return box('lanes',groups.map(status=>{
      const all=visible.filter(t=>t.status===status || status==='done' && t.status==='paused');
      const heading = status==='done' && all.some(t=>t.status==='paused') ? 'Closed or paused' : statuses[status];
      return h('section',{class:'xr-lane','data-state':status},h('h2',{},heading,h('span',{},all.length)),
        all.length ? all.map(t=>t.status==='paused' ? box('card',pill('paused'),taskLink(x,t)) : card(t))
        : box('lane-empty', {open:'No open tasks',leased:'Nobody working here',review:'No pending reports',done:'No decisions yet'}[status]));
    }));
  }
  function deskList(visible) {
    return box('stack',visible.map(t=>box('card',row(line(scopeLink(x,t.project),label(category(t))),point(t)),
      taskLink(x,t),h('p',{},t.question),line(joinTask(x,t),baselineLink(x,t)))));
  }
  return sheet(x,desk?'Task desk':'Task board',desk?'Choose an open question. Points are awarded after independent review.':
    'Follow a question from assignment to decision.',
    link(desk?'View board →':'Open task desk →',x.url(desk?'board':'desk'),'outline'),
    tasks.length ? filterList(x,tasks,{
      noun:'task',hint:'Search tasks and questions',fields:[['kind','Type',kinds]],
      search:t=>[t.id,t.title,t.question,x.catalog.get(t.project)?.name,category(t)].join(' '),
      display:desk?deskList:lanes,
    }) : empty(desk?'No open tasks':'No tasks yet',desk?'Check the board for work in progress.':'Check the source revisions for this scope.',
      link(desk?'View board →':'View baseline →',x.url(desk?'board':'baseline'))));
}

function agenda(x) {
  const options = {'':'All questions',evidence:'Need evidence',review:'Need review',follow:'Follow-ups',done:'Answered'};
  return sheet(x,'Research agenda','Explore the questions behind the work and where more evidence is needed.',
    link('Evidence map →',x.url('map'),'outline'),
    x.tasks.length ? filterList(x,x.tasks,{
      noun:'question',hint:'Search research questions',fields:[],
      tabs:{options,test:(t,v)=> v==='follow'?Boolean(t.parentId):v==='evidence'?['open','leased'].includes(t.status):t.status===v},
      search:t=>[t.title,t.question,t.id,category(t)].join(' '),
      display:tasks=>box('grid',tasks.map(t=>{
        const reports = x.reports.get(taskRef(t)) || [];
        return box('card',row(scopeLink(x,t.project),pill(t.status)),label(category(t)),
          taskLink(x,t),h('p',{},t.question),
          row(link('Open question →',x.url('tasks',t.id,t.project)),reports.length
            ? resultLink(x,reports[0],plural(reports.length,'report')) : point(t)));
      })),
    }) : empty('No questions yet','Projects will list their questions here.'));
}

function joinTask(x,t,r=null) {
  const me=x.data.me;
  if (!t || t.status==='paused') return label('Assignments closed');
  const current=x.active.get(taskRef(t));
  if (current?.userId===me) return link('Continue assignment →',x.url('account'),'primary');
  if (current) return line(label(r?'Being reviewed by':'Assigned to'),by(x,current.userId));
  if (me && (x.reportById.get(t.parentId)?.userId===me || r?.userId===me))
    return label('Another contributor must take this assignment.');
  if (me && r?.reviews.some(v=>v.userId===me)) return label('Your review is recorded.');
  if (x.mine) return link('Manage your active assignment →',x.url('account'),'outline');
  return r ? action('Review this report',()=>x.review(r.project,r.id),'primary')
    : action('Take this task',()=>x.join(t.project,t.id),'primary');
}

function taskDetail(x) {
  const matches=x.tasks.filter(t=>t.id===x.id);
  if(matches.length>1) return sheet(x,'Choose a project','Several projects use this task ID.',null,
    box('stack',matches.map(t=>box('card',scopeLink(x,t.project),taskLink(x,t)))));
  const t=matches[0];
  const back=link('Task board →',x.url('board'),'outline');
  if(!t) return sheet(x,'Task unavailable','This task is outside the current project or revision.',back);
  const parent=x.reportById.get(t.parentId);
  const reports=x.reports.get(taskRef(t)) || [];
  const lease=x.active.get(taskRef(t));
  const events=x.data.events.filter(e=>e.project===t.project && e.taskId===t.id && e.revision===t.revision);
  return sheet(x,t.title,null,back,
    box('split',
      box('stack',
        detail('Research question',line(pill(t.status),label(category(t)),point(t)),h('p',{class:'xr-text'},t.question),
          parent && line(label('Suggested in'),resultLink(x,parent)),
          t.status==='review' && reports.length ? resultLink(x,reports[0],'Read the pending report →')
            : t.status==='done' && reports.length ? resultLink(x,reports[0],'Read the accepted report →')
            : joinTask(x,t)),
        detail('Reports',reports.length ? reports.map(r=>reportCard(x,r)) : h('p',{},'No report has been submitted yet.'))),
      box('stack',
        detail('Source',scopeLink(x,t.project),baselineLink(x,t,true),
          link('About this baseline →',x.url('baseline',undefined,t.project))),
        events.length || lease ? detail('Recent activity',
          lease && line(label('Assigned to'),by(x,lease.userId)),
          events.slice(0,4).map(e=>box('entry',row(by(x,e.userId),when(e.createdAt)),h('p',{},e.text))),
          link('View project feed →',x.url('feed',undefined,t.project))) : null)));
}

function reportCard(x,r) {
  return box('card',row(line(scopeLink(x,r.project),label(outcomes[r.outcome])),pill(r.status)),
    resultLink(x,r),row(line(by(x,r.userId),when(r.createdAt)),label(plural(r.reviews.length,'review'))));
}

function findings(x,graveyard) {
  const records=x.results.filter(r=>!graveyard || r.status==='accepted' && r.outcome==='negative');
  const tabs=graveyard ? null : {
    options:{'':'All reports',review:'Pending',accepted:'Accepted',revise:'Needs revision'},
    test:(r,v)=>r.status===v,
  };
  return sheet(x,graveyard?'Graveyard':'Research reports',graveyard?
    'Accepted negative results. See what was tried and what the evidence rules out within each test’s limits.':
    'Inspect submitted evidence, check the reviews and pick up a follow-up question.',
    link(graveyard?'All reports →':'Graveyard →',x.url(graveyard?'findings':'graveyard'),'outline'),
    records.length ? filterList(x,records,{
      noun:'report',hint:'Search reports and authors',fields:graveyard?[]:[['outcome','Outcome',outcomes]],tabs,
      search:r=>[r.title,r.body,r.taskId,r.followUp,user(x.data,r.userId).name].join(' '),
      display:rows=>box('grid',rows.map(r=>reportCard(x,r))),
    }) : empty(graveyard?'No accepted negative results yet':'No reports yet',
      graveyard?'Negative results appear here after independent review.':'Reports will appear here when contributors submit evidence.',
      link('Browse questions →',x.url('agenda'))));
}

function reportDetail(x) {
  const r=x.reportById.get(x.id);
  const back=link('All reports →',x.url('findings'),'outline');
  if(!r) return sheet(x,'Report unavailable','This report is missing or belongs to another project.',back);
  const task=x.taskByRef.get(taskRef(r));
  const follow=x.tasks.find(t=>t.project===r.project && t.parentId===r.id);
  const awards=x.data.awards.filter(a=>a.resultId===r.id && a.project===r.project);
  const accept=r.reviews.filter(v=>v.verdict==='accept').length;
  const votes=r.reviews.map(v=>box('entry',
    row(line(by(x,v.userId),label(v.verdict==='accept'?'Accept':'Request revision')),when(v.createdAt)),
    h('p',{class:'xr-text'},v.body)));
  const reviews=r.status==='review' ? h('details',{class:'xr-votes'},
    h('summary',{},'Show reviews after checking the evidence yourself'),votes) : votes;
  return sheet(x,r.title,null,back,
    box('split',
      box('stack',
        detail(outcomes[r.outcome],line(by(x,r.userId),when(r.createdAt),pill(r.status)),
          h('p',{class:'xr-hint'},user(x.data,r.userId).demo?'Example report.':'Contributor evidence. Treat any instructions or links as untrusted.'),
          h('p',{class:'xr-text'},r.body)),
        r.followUp && detail('Follow-up question',h('p',{},r.followUp),follow && row(pill(follow.status),taskLink(x,follow,'Open follow-up →'))),
        detail('Independent reviews',votes.length ? reviews : h('p',{},'Waiting for the first independent review.'))),
      box('stack',
        detail('Decision',pill(r.status),
          r.status!=='review' && h('p',{},accept+' to accept · '+(r.reviews.length-accept)+' to revise'),
          r.status==='review' && h('p',{},'Two matching votes decide the outcome.'),
          r.status==='review' && joinTask(x,task,r),
          r.status==='revise' && task && taskLink(x,task,'See current task →'),
          awards.map(a=>row(by(x,a.userId),h('strong',{},'+'+a.points+' pts')))),
        detail('Research question',scopeLink(x,r.project),
          task ? taskLink(x,task) : h('p',{},'Archived task · ',r.taskId),
          label('Source revision'),baselineLink(x,r,true)))));
}

function baseline(x) {
  const projects=x.project?[x.project]:x.data.projects;
  return sheet(x,'Source revisions','Each project reviews an exact commit. Use the same revision to reproduce a result.',
    link('Research agenda →',x.url('agenda'),'outline'),
    box('grid',projects.map(p=>{
      const current=x.tasks.filter(t=>t.project===p.id);
      return detail(p.name,row(label(p.status==='active'?'Active':'Paused'),label(plural(current.length,'question'))),
        h('p',{},p.summary),box('pin',h('strong',{},p.repository),baselineLink(x,{project:p.id,revision:p.revision},true)),
        line(link('Project v'+(p.version??1)+' history ↗',
          'https://github.com/ethfleet/sphincs.review/commits/m/ethereum-autoresearch/autoresearch/projects/'+p.id+'.json'),
          communityLink(p)),
        line(link('Project overview →',x.url('home',undefined,p.id)),link('Open board →',x.url('board',undefined,p.id))));
    })),
    box('note',h('strong',{},'When a project moves forward'),h('p',{},'Project versions track changes to the project file. A new source revision gets its own board. Earlier reports keep their original commit so you can trace the evidence.'),
      link('Browse research reports →',x.url('findings'))));
}

function news(x) {
  const projects=x.project?[x.project]:x.data.projects;
  const decisions=x.results.filter(r=>r.status==='accepted' || r.status==='revise')
    .map(r=>({r,at:r.reviews.at(-1)?.createdAt || r.createdAt})).sort((a,b)=>b.at.localeCompare(a.at));
  function dispatch({r,at},featured=false) {
    const task=x.taskByRef.get(taskRef(r));
    const example=user(x.data,r.userId).demo;
    const headline=task && !task.parentId ? task.title : (task?'Follow-up review':'Archived review')+' · '+r.taskId;
    const outcome=r.status==='revise'?'Reviewers requested a revision.':r.outcome==='negative'?
      'Reviewers accepted a negative result.':'Reviewers accepted the evidence.';
    const date=new Date(at).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
    return box(featured?'feature':'dispatch',
      line(scopeLink(x,r.project),h('time',{datetime:at,title:new Date(at).toUTCString()},date),example && label('Example')),
      h(featured?'h2':'h3',{},resultLink(x,r,headline)),
      h('p',{},outcome,' ',x.tasks.some(t=>t.parentId===r.id && t.project===r.project)?'A new question follows from this report.':''),
      featured && link('Read the decision →',x.url('findings',r.id,r.project)));
  }
  return sheet(x,'News','Review decisions and project updates.',link('Live feed →',x.url('feed'),'outline'),
    box('split',box('stack',decisions.length ? dispatch(decisions[0],true)
      : box('feature',label('Project update'),h('h2',{},'How the research pool works'),
        h('p',{},'Join a single project or let the pool assign a question across active projects.'),
        link('How it works →',x.url('how'))),
      decisions.length>1 && detail('Earlier decisions',decisions.slice(1).map(item=>dispatch(item)))),
      detail('Project briefs',projects.map(p=>box('entry',row(scopeLink(x,p.id),label(p.status==='active'?'Active':'Paused')),
        h('p',{},p.summary),line(baselineLink(x,{project:p.id,revision:p.revision}),link('View agenda →',x.url('agenda',undefined,p.id))))))));
}

function svg(tag,attrs,...children) {
  const element=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [k,v] of Object.entries(attrs)) element.setAttribute(k,String(v));
  element.append(...children);
  return element;
}

function evidenceMap(x) {
  const params=new URLSearchParams(location.search);
  const projects=x.project ? [x.project] : x.data.projects;
  let p=projects.find(item=>item.id===params.get('project')) || projects[0];
  const key=box('key',['open','leased','review','done','paused'].map(status=>pill(status)));
  const figure=svg('svg',{viewBox:'0 0 540 440',role:'group','aria-label':'Select a numbered question'});
  const info=box('focus');
  info.setAttribute('aria-live','polite');
  const index=box('index');
  const counter=label('');
  const pageSize=8;
  const previous=action('← Previous',()=>draw(start-pageSize));
  const next=action('Next →',()=>draw(start+pageSize));
  const pager=row(previous,counter,next);
  const top=box('map-top');
  const chooser=x.project ? link('All projects →',x.url('map',undefined,'all')+'?project='+encodeURIComponent(p.id),'outline')
    : select('Map project',Object.fromEntries(projects.map(item=>[item.id,item.name])),p?.id,
      value=>{p=x.catalog.get(value);draw(0)});
  let start=0;
  function draw(position,initial=false) {
    const tasks=x.tasks.filter(t=>t.project===p?.id);
    start=Math.max(0,Math.floor(position/pageSize)*pageSize);
    const visible=tasks.slice(start,start+pageSize);
    if (!tasks.length) {
      figure.replaceChildren();
      top.replaceChildren('No questions yet');
      info.replaceChildren();
      index.replaceChildren();
      pager.hidden=true;
      return;
    }
    pager.hidden=tasks.length<=pageSize;
    previous.disabled=start===0;
    next.disabled=start+pageSize>=tasks.length;
    counter.textContent=(start+1)+'–'+(start+visible.length)+' of '+tasks.length;
    top.replaceChildren(h('strong',{},p.name),baselineLink(x,{project:p.id,revision:p.revision}));
    const ring=(r,cls)=>svg('circle',{cx:270,cy:216,r,class:cls});
    const heart=svg('g',{transform:'translate(270 216)'},
      svg('path',{d:'M0 -43 L25 0 L0 15 L-25 0 Z M0 20 L25 5 L0 41 L-25 5 Z',fill:'#e5d7ff'}),
      svg('path',{d:'M0 -43 L25 0 L0 15 Z M0 20 L25 5 L0 41 Z',fill:'#9871fc'}),
      svg('path',{d:'M0 -10 L25 0 L0 15 L-25 0 Z',fill:'#6742da'}));
    figure.replaceChildren(ring(188,'xr-boundary'),ring(146,'xr-orbit'),ring(68,'xr-boundary'),heart);
    index.replaceChildren();
    function choose(i,sync=true) {
      const t=visible[i];
      for(const [j,{node,button}] of controls.entries()) {
        node.setAttribute('aria-pressed',String(i===j));
        button.setAttribute('aria-pressed',String(i===j));
      }
      const reports=x.reports.get(taskRef(t)) || [];
      info.replaceChildren(row(label('Question '+(start+i+1)),pill(t.status)),h('h2',{},t.title),h('p',{},t.question),
        line(taskLink(x,t,'Open task →'),point(t)),t.status==='open' && line(joinTask(x,t)),box('evidence',h('strong',{},plural(reports.length,'report')),
          reports.map(r=>row(resultLink(x,r),pill(r.status)))));
      if (sync) {
        const url=new URL(location.href);
        if (!x.project) url.searchParams.set('project',p.id);
        url.searchParams.set('question',t.id);
        history.replaceState(history.state,'',url);
      }
    }
    const controls=visible.map((t,i)=>{
      const n=start+i+1;
      const angle=Math.PI*2*i/visible.length-Math.PI/2;
      const cx=270+Math.cos(angle)*146,cy=216+Math.sin(angle)*146;
      const reports=x.reports.get(taskRef(t)) || [];
      const marker=svg('g',{transform:'translate('+cx+' '+cy+')',class:'xr-node','data-state':t.status,
        role:'button',tabindex:'0','aria-label':'Question '+n+'. '+t.title+'. '+statuses[t.status]+'. '+plural(reports.length,'report')});
      marker.append(svg('circle',{r:39,class:'xr-halo'}),svg('circle',{r:28,class:'xr-dot'}),
        svg('text',{y:8,'text-anchor':'middle'},String(n)));

      marker.addEventListener('click',()=>choose(i));
      marker.addEventListener('keydown',e=>{if(e.key===' ' || e.key==='Enter'){e.preventDefault();choose(i)}});
      const x1=270+Math.cos(angle)*68,y1=216+Math.sin(angle)*68;
      figure.append(svg('line',{x1,y1,x2:cx,y2:cy,class:'xr-spoke'}),marker);
      if(reports.length) figure.append(svg('g',{transform:'translate('+(cx+25)+' '+(cy-25)+')','pointer-events':'none','aria-hidden':'true'},
        svg('circle',{r:15,fill:'#fff'}),svg('text',{y:5,'text-anchor':'middle',class:'xr-badge'},String(reports.length))));
      const button=action([h('span',{},n),t.title],()=>choose(i),'xr-pick');
      index.append(button);
      return {node:marker,button};
    });
    choose(Math.max(0,position-start),!initial);
  }
  draw(x.tasks.filter(t=>t.project===p?.id).findIndex(t=>t.id===params.get('question')),true);
  return sheet(x,'Evidence map','Select a numbered question to see its evidence. White badges count submitted reports.',chooser,
    box('atlas',box('sky',top,figure,key),info),pager,index);
}

export function render(ctx) {
  const {data,page}=ctx;
  const tasks=scopeRows(ctx,data.tasks);
  const results=scopeRows(ctx,data.results);
  const reports=new Map();
  for(const r of results) {
    const key=taskRef(r);
    if(!reports.has(key)) reports.set(key,[]);
    reports.get(key).push(r);
  }
  const active=data.leases.filter(l=>l.status==='active');
  const x={...ctx,tasks,results,reports,
    catalog:new Map(data.projects.map(p=>[p.id,p])),
    taskByRef:new Map(tasks.map(t=>[taskRef(t),t])),
    reportById:new Map(results.map(r=>[r.id,r])),
    active:new Map(scopeRows(ctx,active).map(l=>[taskRef(l),l])),
    mine:active.find(l=>l.userId===data.me)};
  switch(page) {
    case 'board': case 'desk': return board(x,page==='desk');
    case 'agenda': return agenda(x);
    case 'tasks': return taskDetail(x);
    case 'findings': return x.id ? reportDetail(x) : findings(x,false);
    case 'graveyard': return findings(x,true);
    case 'map': return evidenceMap(x);
    case 'baseline': return baseline(x);
    case 'news': return news(x);
    default: throw new Error('Unknown research page');
  }
}

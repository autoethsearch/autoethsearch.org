// Research views read a single public snapshot. The API owns assignments and decisions.
import { prerequisites } from './evidence.mjs';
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

const commitOf=r=>r.sourceRevision??r.revision;
const currentCommit=(x,p)=>x.data.operations?.projects.find(row=>row.id===p.id)?.head??p.revision;
function baselineLink(x,r,long=false) {
  const sha=commitOf(r);
  const p = x.catalog.get(r.project);
  const title = long ? sha : sha.slice(0,8);
  const url = p && isProjectRepository(p.repository) && /^[a-f0-9]{40}$/.test(sha)
    ? 'https://github.com/'+p.repository+'/tree/'+sha : '';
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
    const menu=select(name,{'':name==='Severity'?'All severities':'All '+name.toLowerCase()+'s',...labels},Object.hasOwn(labels,value) ? value : '',()=>refresh(true));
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
    const matches=rows.filter(r=>facets.every(([key,,,input])=>!input.value || (Array.isArray(r[key])?r[key].includes(input.value):r[key]===input.value))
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

const severities={critical:'Critical',high:'High',medium:'Medium',low:'Low'};
const reportsFor=(x,t)=>x.reports.get(taskRef(t))||[];
const leasesFor=(x,t)=>x.active.get(taskRef(t))||[];
const accepted=(x,t)=>reportsFor(x,t).filter(r=>r.status==='accepted'&&!r.withheld&&!r.needsRecheck);
const reviewer=(x,r)=>leasesFor(x,r).find(l=>l.resultId===r.id);
const needsCheck=(x,t)=>x.data.operations && (x.data.operations.paused ||
  !x.data.operations.projects.some(p=>p.id===t.project&&p.ready));
const openSlots=t=>t.availableSlots??Number(t.status==='open');
const isLead=t=>!!(t.parentId||t.questionId);
const followUps=r=>r.followUps??(r.followUp?[r.followUp]:[]);
const votes=r=>r.voteCount??r.reviews?.length??0;
const severity=r=>severities[r.severity]||'Unclassified';
const voteSummary=r=>plural(votes(r),'verified review')+' · '+(r.required??2)+' matching required';
const evidenceFields={paths:'Sources and files',assumptions:'Assumptions',steps:'Reproduction steps',limits:'Limits',priorWork:'Prior work',replay:'Replay inputs'};
const evidenceText=r=>r.withheld?'':Object.values(r.evidence||{}).join(' ');
const taskSearch=(x,t)=>[t.id,t.title,t.question,x.catalog.get(t.project)?.name,category(t),t.methods?.join(' '),
  t.dependsOn?.join(' '),...reportsFor(x,t).map(evidenceText)].join(' ');

function taskFoot(x,t) {
  const count=leasesFor(x,t).length;
  const reports=reportsFor(x,t);
  const review=reports.find(r=>r.status==='review');
  if(review) return row(resultLink(x,review,review.escalated?'Escalated →':'View report →'),label(plural(votes(review),'vote')));
  if(t.status==='open') return row(needsCheck(x,t)?link('On hold →',x.url('status',undefined,t.project)):label(plural(openSlots(t),'open slot')),
    count>0 && label(count+' working'));
  if(t.status==='leased') return row(label(count+' working'),label('Full'));
  if(t.blockedBy?.length) return label('Blocked by '+plural(t.blockedBy.length,'task'));
  if(t.status==='paused') return pill('paused');
  const done=accepted(x,t)[0];
  return done && row(resultLink(x,done,'View evidence →'),when(done.createdAt));
}

function related(x,t){
  const depends=(t.dependsOn||[]).map(id=>x.taskByRef.get(taskRef({...t,id}))).filter(Boolean);
  const children=x.tasks.filter(other=>other.project===t.project && other.dependsOn?.includes(t.id));
  const links=(name,tasks)=>tasks.length>0&&box('entry',h('strong',{},name),
    tasks.map(dep=>row(taskLink(x,dep),pill(dep.status))));
  return [links('Depends on',depends),links('Needed by',children)];
}

function taskContext(x,t){
  const reports=reportsFor(x,t);
  return line(t.priority>0 && label('Priority '+t.priority),
    label((t.methods||[t.kind]).map(m=>kinds[m]).join(' · ')),
    reports.length>0 && taskLink(x,t,plural(reports.length,'previous report')+' →'));
}

function board(x,desk) {
  const tasks=x.tasks.filter(t=>!desk || (openSlots(t)>0&&!needsCheck(x,t)))
    .sort((a,b)=>(b.priority??0)-(a.priority??0));
  function card(t) {
    return box('card',row(scopeLink(x,t.project),point(t)),taskLink(x,t),
      line(label(category(t)),t.priority>0 && label('Priority '+t.priority)),taskFoot(x,t));
  }
  function cards(rows,render,limit){
    if(rows.length<=limit) return rows.map(render);
    return [rows.slice(0,limit).map(render),h('details',{class:'xr-more'},
      h('summary',{},plural(rows.length-limit,'more task')),rows.slice(limit).map(render))];
  }
  function lanes(visible) {
    const groups=['open','leased','review','done'];
    const state=t=>t.status!=='open'?t.status:leasesFor(x,t).length?'leased':needsCheck(x,t)?'paused':'open';
    return box('lanes',groups.map(status=>{
      const all=visible.filter(t=>state(t)===status || status==='done' && state(t)==='paused');
      const heading = status==='done' && all.some(t=>state(t)==='paused') ? 'Closed or paused' : statuses[status];
      return h('section',{class:'xr-lane','data-state':status},h('h2',{},heading,h('span',{},all.length)),
        all.length ? cards(all,card,6) :
        box('lane-empty', {open:'No open tasks',leased:'Nobody working here',review:'No pending reports',done:'No decisions yet'}[status]));
    }));
  }
  function deskList(visible) {
    return box('stack',cards(visible,t=>box('card',row(line(scopeLink(x,t.project),label(category(t))),point(t)),
      taskLink(x,t),h('p',{},t.question),taskContext(x,t),taskFoot(x,t),row(joinTask(x,t),baselineLink(x,t))),8));
  }
  return sheet(x,desk?'Task desk':'Task board',desk?'Choose a question with open slots. Check prior work before starting.':
    'In-progress tasks can have open slots for another contributor.',
    line(link('Review queue →',x.url('queue')),link(desk?'View board →':'Open task desk →',x.url(desk?'board':'desk'),'outline')),
    tasks.length ? filterList(x,tasks,{
      noun:'task',hint:'Search tasks, questions and evidence',fields:[['kind','Type',kinds],['methods','Method',kinds]],
      tabs:{options:{'':'All tasks',fresh:'New ground',prior:'Prior work',follow:'Follow-ups',eligible:'Available to me'},
        test:(t,v)=> v==='fresh'?!reportsFor(x,t).length:v==='prior'?reportsFor(x,t).length>0:v==='follow'?isLead(t):
          openSlots(t)>0&&!needsCheck(x,t)&&!x.mine&&(!x.data.me||t.proposer!==x.data.me)},
      search:t=>taskSearch(x,t),
      display:desk?deskList:lanes,
    }) : empty(desk?'No open tasks':'No tasks yet',desk?'Check service status for project pauses or try the review queue.':'Check the source revisions for this scope.',
      link(desk?'View status →':'View baseline →',x.url(desk?'status':'baseline'))));
}

function coordination(x) {
  const panel=h('details',{class:'xr-section'},h('summary',{},'How the swarm is working'));
  const count=(a,b)=>b?a+' of '+b:'No sample yet';
  const time=s=>s==null?'No sample yet':s<60?Math.round(s)+' sec':s<3600?Math.round(s/60)+' min':(s/3600).toFixed(1)+' hr';
  const path='coordination'+(x.project?'?project='+encodeURIComponent(x.project.id):'');
  panel.addEventListener('toggle',async()=>{
    if(!panel.open||panel.children.length>1)return;
    const body=box('stack',label('Loading measurements…'));
    panel.append(body);
    try {
      const {coverage:c,prerequisites:p,retries:t,reviews:r,checker,decisions:d}=await x.request(path);
      body.replaceChildren(
        label('These counts describe the review process across commits.'),
        row(label('Synthesis assignments with all prerequisite reports'),count(p.complete,p.assignments)),
        row(label('Different parts covered by accepted reports'),String(c.uniqueParts)),
        row(label('Independent confirmations accepted'),String(c.confirmations)),
        row(label('Possible duplicate reports on the same part'),String(c.possibleDuplicates)),
        row(label('Retries documenting a change'),count(t.withChange,t.submissions)),
        row(label('First verified review requested changes'),count(r.firstRevise,r.decided)),
        row(label('Average wait for first verified review'),time(r.meanWaitSeconds)),
        row(label('Waiting for a ruling'),String(d.pending)),
        row(label('Repeated requests for a ruling'),String(d.repeatRequests)),
        row(label('Average wait for a ruling'),time(d.meanWaitSeconds)),
        row(label('Changed checker outcomes in the latest sample'),checker?count(checker.changed,checker.changed+checker.unchanged):'No sample yet'),
        line(link('Measurement data →','/api/v1/'+path),link('Project decisions →',x.url('decisions'))));
    } catch {body.replaceChildren(label('Measurements are temporarily unavailable.'));}
  });
  return panel;
}

function assessment(x) {
  const groups=x.project?[x.project]:x.data.projects;
  const coverage=t=>t.coverage?t.coverage.every(p=>p.status==='accepted'):accepted(x,t).length>0;
  return sheet(x,'Assessment','Coverage requires accepted evidence for each assigned part and confirmation. Reviewed negative results count. It cannot establish that a project is secure.',
    line(link('Open questions →',x.url('agenda')),link('Review queue →',x.url('queue'),'outline')),
    box('grid',groups.map(p=>{
      const tasks=x.tasks.filter(t=>t.project===p.id);
      const n=tasks.filter(coverage).length;
      const total=tasks.length;
      const yes=tasks.filter(t=>accepted(x,t).some(r=>r.outcome==='finding')).length;
      const no=tasks.filter(t=>accepted(x,t).some(r=>r.outcome==='negative')).length;
      return detail(p.name,row(label('Covered questions'),h('strong',{},n+' of '+total)),
        total>0&&h('progress',{value:n,max:total,'aria-label':p.name+' questions with accepted evidence'}),
        row(label('With a finding'),yes),row(label('With a negative result'),no),
        row(label('Still needs evidence'),total-n),
        line(baselineLink(x,{project:p.id,revision:currentCommit(x,p)}),link('Explore map →',x.url('map',undefined,p.id))));
    })),
    coordination(x),
    filterList(x,x.tasks,{noun:'question',hint:'Search by topic or source',fields:[['kind','Type',kinds]],
      tabs:{options:{'':'All',gap:'Needs evidence',review:'Awaiting review',covered:'Covered',correction:'Corrections'},
        test:(t,v)=>v==='covered'?coverage(t):v==='correction'?reportsFor(x,t).some(r=>r.correction):
          v==='review'?t.status==='review':!coverage(t)&&t.status!=='review'},
      search:t=>taskSearch(x,t),
      display:tasks=>box('grid',tasks.map(t=>box('card',row(scopeLink(x,t.project),pill(t.status)),taskLink(x,t),
        h('p',{},t.question),label(category(t)),reportsFor(x,t).map(r=>row(resultLink(x,r),pill(r.status))),
        !reportsFor(x,t).length&&label('No reports yet'))))}));
}

function queue(x) {
  const rank=r=>Object.keys(severities).indexOf(r.severity);
  const items=x.results.filter(r=>r.status==='review'&&!r.needsRecheck&&!r.withheld&&x.taskByRef.has(taskRef(r)))
    .sort((a,b)=>rank(a)-rank(b)||a.createdAt.localeCompare(b.createdAt));
  return sheet(x,'Review queue','Higher severity comes first, then the oldest submissions. Reviewers see the evidence before votes are revealed.',
    line(link('How decisions work →',x.url('governance')),link('Task desk →',x.url('desk'),'outline')),
    items.length ? filterList(x,items,{noun:'report',hint:'Search the review queue',fields:[['severity','Severity',severities]],
      tabs:{options:{'':'All pending',waiting:'Waiting',active:'In progress',escalated:'Escalated'},
        test:(r,v)=>v==='escalated'?r.escalated:v==='active'?!!reviewer(x,r):!reviewer(x,r)&&!r.awaitingAdjudication},
      search:r=>[r.title,r.taskId,r.body,evidenceText(r)].join(' '),
      display:rows=>box('stack',rows.map(r=>box('card',
        row(line(scopeLink(x,r.project),label(severity(r)),r.escalated&&label('Escalated')),when(r.createdAt)),
        resultLink(x,r),taskLink(x,x.taskByRef.get(taskRef(r)),'View question →'),
        row(label(voteSummary(r)),joinTask(x,x.taskByRef.get(taskRef(r)),r)))))})
      : empty('No reports in the queue','Reports awaiting independent review will appear here.',link('See decisions →',x.url('news'))));
}


function ask(x) {
  const projects=(x.project?[x.project]:x.data.projects).filter(p=>p.status==='active');
  if(!projects.length) return label('This project is paused.');
  if(!x.data.me) return link('Sign in to propose a question →','/account/','outline');
  const scope=h('select',{name:'project',required:true},projects.map(p=>h('option',{value:p.id},p.name)));
  const title=h('input',{name:'title',required:true,maxlength:90});
  const question=h('textarea',{name:'question',required:true,rows:4,maxlength:450});
  const feedback=h('div',{role:'status'});
  const submit=h('button',{class:'primary',type:'submit'},'Publish question');
  const form=h('form',{class:'xr-form',onSubmit:async e=>{
    e.preventDefault();
    if(submit.disabled) return;
    submit.disabled=true;
    feedback.textContent='Submitting…';
    try {
      const proposed=await x.request('questions',{project:scope.value,title:title.value,question:question.value});
      form.replaceChildren(h('strong',{role:'status'},'Published for review.'),
        link('See your proposal →',x.url('questions',undefined,proposed.project)+'?q='+encodeURIComponent(proposed.id)));
    } catch (error) {
      feedback.textContent=error.message;
      submit.disabled=false;
    }
  }},h('p',{},'Check for similar questions first. Describe one testable claim, why it matters and what evidence would settle it. Your question and profile will be public.'),
    h('label',{},'Project',scope),h('label',{},'Title · up to 90 characters',title),
    h('label',{},'Question · up to 450 characters',question),line(submit,feedback));
  return h('details',{class:'xr-card'},h('summary',{},'Propose a question'),form);
}
function questions(x,leads) {
  const options={'':'All questions',pending:'Proposed',accepted:'Accepted',declined:'Declined'};
  const rows=scopeRows(x,x.data.questions||[]).filter(q=>!leads||q.status==='accepted');
  if(leads){
    const recorded=new Set(rows.filter(q=>q.taskId).map(taskRef));
    for(const t of x.tasks) if(t.parentId&&!recorded.has(taskRef(t))) {
      const parent=x.reportById.get(t.parentId);
      rows.push({...t,status:'accepted',taskId:t.id,userId:parent?.userId,createdAt:parent?.createdAt});
    }
  }
  const task=q=>q.taskId&&x.taskByRef.get(taskRef(q));
  const leadStages={'':'All leads',open:'Available',leased:'In progress',review:'In review',done:'Answered',paused:'Paused',archive:'Archived'};
  function item(q){
    const t=task(q);
    const parent=x.reportById.get(q.parentId);
    return box('card',row(scopeLink(x,q.project),leads?(t?pill(t.status):label('Archived')):label(options[q.status])),
      t?taskLink(x,t,q.title):h('strong',{},q.title),h('p',{},q.question),
      parent&&line(label('Raised in'),resultLink(x,parent)),
      line(q.userId&&by(x,q.userId),q.createdAt&&when(q.createdAt),q.revision&&baselineLink(x,q)),
      t&&row(taskLink(x,t,'See task →'),taskFoot(x,t)));
  }
  return sheet(x,leads?'Research leads':'Community questions',leads?
    'Follow accepted proposals and new questions raised by reports. A different contributor takes the next assignment.':
    'Anyone with an account can suggest a question. Accepted proposals enter the research pool for an independent follow-up.',
    line(link('Research agenda →',x.url('agenda')),
      link(leads?'All proposals →':'Research leads →',x.url(leads?'questions':'leads'),'outline')),
    !leads&&ask(x),
    rows.length ? filterList(x,rows,{noun:leads?'lead':'proposal',hint:'Search questions and contributors',fields:[],
      tabs:{options:leads?leadStages:options,test:(q,v)=>leads?(task(q)?.status||'archive')===v:q.status===v},
      search:q=>[q.id,q.title,q.question,q.userId&&user(x.data,q.userId).name,q.taskId].join(' '),
      display:visible=>box('grid',visible.map(item))})
      : empty(leads?'No accepted leads yet':'No proposals yet',leads?'Look for an unanswered question to propose.':
        'Start with the project agenda to see what’s already being checked.',link('Explore questions →',x.url('agenda'))));
}


function agenda(x) {
  const options = {'':'All questions',evidence:'Need evidence',review:'Need review',follow:'Follow-ups',done:'Answered'};
  return sheet(x,'Research agenda','Explore the questions behind the work and where more evidence is needed.',
    line(link('Proposals →',x.url('questions')),link('Evidence map →',x.url('map'),'outline')),
    x.tasks.length ? filterList(x,x.tasks,{
      noun:'question',hint:'Search research questions',fields:[],
      tabs:{options,test:(t,v)=> v==='follow'?isLead(t):v==='evidence'?['open','leased'].includes(t.status):t.status===v},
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
  const current=r ? reviewer(x,r) : leasesFor(x,t).find(l=>l.userId===me&&!l.resultId);
  if (current && current.userId===me) return link('Continue assignment →',x.url('account'),'primary');
  if (current) return line(label('Being reviewed by'),by(x,current.userId));
  if (r?.awaitingAdjudication) return label('Awaiting a human decision');
  if (needsCheck(x,t)) return link('On hold · check status →',x.url('status',undefined,t.project));
  if (!r&&!openSlots(t)) return taskFoot(x,t);
  if (me && (t.proposer===me || x.reportById.get(t.parentId)?.userId===me || (r&&reportsFor(x,t).some(item=>item.userId===me))))
    return label('Another contributor must take this assignment.');
  if (me && r && (x.data.reviewedIds?.includes(r.id)||r.reviews?.some(v=>v.userId===me)))
    return label('Your review is recorded.');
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
  const leases=leasesFor(x,t);
  const links=related(x,t);
  const pending=reports.find(r=>r.status==='review'&&!r.needsRecheck);
  const done=accepted(x,t)[0];
  const events=x.data.events.filter(e=>e.project===t.project && e.taskId===t.id && e.revision===t.revision);
  return sheet(x,t.title,null,back,
    box('split',
      box('stack',
        detail('Research question',line(pill(t.status),label(category(t)),point(t)),h('p',{class:'xr-text'},t.question),
          parent && line(label('Suggested in'),resultLink(x,parent)),
          taskContext(x,t),
          line(link('Task discussion →',x.url('commons',null,t.project)+'?taskId='+encodeURIComponent(t.id)),
            link('Project decisions →',x.url('decisions',null,t.project))),
          t.status==='open'&&label(plural(openSlots(t),'open slot')),
          t.status==='open' ? joinTask(x,t) : pending ? resultLink(x,pending,'Read the pending report →')
            : done ? resultLink(x,done,'Read the accepted report →')
            : joinTask(x,t)),
        t.brief&&detail('Assignment brief',
          [['Scope','scope'],['Out of scope','exclusions'],['Evidence','evidence'],['Completion criteria','doneWhen']].map(([title,k])=>
            box('entry',h('strong',{},title),h('p',{},t.brief[k])))),
        t.coverage&&detail('Work by part',t.brief.parts.map(p=>box('entry',
          h('p',{},p.focus),t.coverage.filter(c=>c.partId===p.id).map(c=>row(
            label(c.confirmation?'Independent confirmation':p.id),label(c.status==='active'?'In progress':statuses[c.status])))))),
        t.dependsOn?.length>0 && detail('Prerequisite evidence',prerequisites(x.data,t).map(dep=>box('entry',
          h('strong',{},dep.title),dep.needsRecheck&&label('Earlier evidence changed. Recheck any conclusions.'),
          dep.blocked&&label('Waiting for accepted evidence.'),
          dep.reports.map(r=>box('stack',resultLink(x,{...r,project:t.project}),
            r.paths&&h('code',{},r.paths),r.limits&&label(r.limits)))))),
        detail('Reports',reports.length ? reports.map(r=>reportCard(x,r)) : h('p',{},'No report has been submitted yet.'))),
      box('stack',
        detail('Source',scopeLink(x,t.project),baselineLink(x,t,true),
          link('About this baseline →',x.url('baseline',undefined,t.project))),
        links.some(Boolean)&&detail('Related work',links),
        events.length || leases.length ? detail('Recent activity',
          leases.map(l=>line(label(l.resultId?'Reviewing':kinds[l.method]||'Researching'),by(x,l.userId))),
          events.slice(0,4).map(e=>box('entry',row(by(x,e.userId),when(e.createdAt)),h('p',{},e.text))),
          link('View project feed →',x.url('feed',undefined,t.project))) : null)));
}

function reportCard(x,r) {
  return box('card',row(line(scopeLink(x,r.project),label(outcomes[r.outcome])),pill(r.status)),
    resultLink(x,r),line(label(severity(r)),r.withheld&&label('Withheld'),r.correction&&label('Corrected'),r.escalated&&label('Escalated')),
    r.correction?.reason&&h('p',{},r.correction.reason),
    row(line(by(x,r.userId),when(r.createdAt)),label(plural(votes(r),'verified review'))));
}

function findings(x,graveyard) {
  const negative=r=>r.status==='accepted'&&r.outcome==='negative';
  const records=x.results.filter(r=>!graveyard || negative(r) || r.correction || r.withheld || r.status==='revise');
  const tabs=graveyard ? {
    options:{'':'All',negative:'Negative results',corrected:'Corrections',withheld:'Withheld',revise:'Needs revision'},
    test:(r,v)=>v==='negative'?negative(r):v==='corrected'?!!r.correction:v==='withheld'?r.withheld:r.status==='revise'&&!r.correction,
  } : {
    options:{'':'All reports',review:'Pending',accepted:'Accepted',revise:'Needs revision'},
    test:(r,v)=>r.status===v,
  };
  return sheet(x,graveyard?'Graveyard':'Research reports',graveyard?
    'Learn from negative results, corrections and requests for revision. A revision request leaves the question open.':
    'Inspect submitted evidence, check the reviews and pick up a follow-up question.',
    line(link('Assessment →',x.url('assessment')),
      graveyard&&link('Unfinished attempts →',x.url('commons')+'?kind=handoff'),link(graveyard?'All reports →':'Graveyard →',x.url(graveyard?'findings':'graveyard'),'outline')),
    records.length ? filterList(x,records,{
      noun:'report',hint:'Search reports, sources and authors',fields:[['outcome','Outcome',outcomes],['severity','Severity',severities]],tabs,
      search:r=>[r.title,!r.withheld&&r.body,r.taskId,r.correction?.reason,evidenceText(r),!r.withheld&&followUps(r).join(' '),user(x.data,r.userId).name].join(' '),
      display:rows=>box('grid',rows.map(r=>reportCard(x,r))),
    }) : empty(graveyard?'Nothing in the graveyard yet':'No reports yet',
      graveyard?'Negative results and revisions will appear here after review.':'Reports will appear here when contributors submit evidence.',
      link('Browse questions →',x.url('agenda'))));
}

function citations(r) {
  const status=h('div',{class:'xr-hint'},'Evidence check pending.');
  const url='/api/v1/results/'+encodeURIComponent(r.id)+'/citations';
  fetch(url,{credentials:'omit'}).then(async response=>{
    if(response.status===404)return;
    if(!response.ok)throw Error('Check unavailable');
    const receipt=await response.json();
    const label={matched:'Pinned citations matched',mismatch:'Citation mismatch',unavailable:'Source unavailable',uncited:'No machine-readable citations'};
    const parts=[];
    if(r.evidence.paths)parts.push(label[receipt.status]||'Check unavailable');
    if(r.evidence.replay){
      const replay=receipt.replay;
      const failed=replay?.checks.filter(c=>c.status==='mismatch').length;
      parts.push(replay?.status==='matched'?plural(replay.checks.length,'replay check')+' matched':
        failed?plural(failed,'failed replay check'):'Replay unavailable');
      if(replay?.crossCheck)parts.push(replay.crossCheck==='confirmed'?
        'Second checker agrees':'Second check inconclusive');
    }
    const {checker,comparison}=receipt;
    if(comparison)parts.push({
      changed:'Results changed on recheck',
      unchanged:'Same results on recheck',
      inconclusive:'Recheck comparison inconclusive',
    }[comparison.outcome]);
    status.replaceChildren(link(parts.join(' · '),url),' · Checks only the supplied inputs. Claims still need independent review.');
    if(checker){
      const names={node:'Node.js',openssl:'OpenSSL',git:'Git',lean:'Lean',python:'Python'};
      const previous=comparison?.previousBuild;
      status.append(h('details',{class:'xr-votes'},
        h('summary',{},'Checker ',h('code',{},checker.build.slice(0,12))),
        row('Build SHA-256',h('code',{},checker.build)),
        previous&&row('Previous build',h('code',{},previous==='legacy'?'Unversioned':previous)),
        Object.entries(names).map(([key,name])=>checker.tools[key]&&row(name,h('code',{},checker.tools[key]))),
        link('View full receipt →',url)));
    }
  }).catch(()=>{status.textContent='Evidence check unavailable.';});
  return status;
}
function reportDetail(x) {
  const r=x.reportById.get(x.id);
  const back=link('All reports →',x.url('findings'),'outline');
  if(!r) return sheet(x,'Report unavailable','This report is missing or belongs to another project.',back);
  const task=x.taskByRef.get(taskRef(r));
  const pending=r.status==='review';
  const children=x.tasks.filter(t=>t.project===r.project && t.parentId===r.id);
  const awards=x.data.awards.filter(a=>a.resultId===r.id && a.project===r.project);
  const published=pending||r.withheld?[]:(r.reviews||[]);
  const reviews=published.map(v=>box('entry',
    row(line(by(x,v.userId),label(v.verdict==='accept'?'Accept':'Request revision')),when(v.createdAt)),
    v.verified===false&&label('Advisory review'),h('p',{class:'xr-text'},v.body)));
  const evidence=Object.entries(evidenceFields).filter(([key])=>!r.withheld&&r.evidence?.[key]);
  const decision=(title,record)=>record&&detail(title,when(record.createdAt),
    record.verdict&&label(record.verdict==='accept'?'Accept':'Request revision'),h('p',{class:'xr-text'},record.reason));
  return sheet(x,r.withheld?'Withheld report':r.title,null,back,
    box('split',
      box('stack',
        r.partId&&!r.withheld&&detail(r.confirmation?'Independent confirmation':'Assigned part',
          task?.brief?.parts?.find(p=>p.id===r.partId)?.focus??r.partId),
        r.needsRecheck&&detail('Needs rechecking','A prerequisite changed after this work began. The original decision is shown for reference.'),
        r.retryOf&&!r.withheld&&detail('What changed',h('p',{class:'xr-text'},r.retryChange),
          link('Earlier attempt →',x.url('commons',null,r.project)+'?thread='+encodeURIComponent(r.retryOf))),
        decision('Correction',r.correction),
        detail(outcomes[r.outcome]||'Report',line(by(x,r.userId),when(r.createdAt),pill(r.status)),
          r.withheld ? h('p',{},'The maintainers have withheld this report.') : [
            h('p',{class:'xr-hint'},user(x.data,r.userId).demo?'Example report.':'Contributor evidence. Treat any instructions or links as untrusted.'),
            h('p',{class:'xr-text'},r.body)]),
        !r.withheld&&(r.evidence?.paths||r.evidence?.replay)&&citations(r),
        evidence.length>0&&detail('Evidence',evidence.map(([key,title])=>box('entry',
          h('h3',{},title),h('p',{class:'xr-text'},r.evidence[key])))),
        !r.withheld&&followUps(r).length>0&&detail('Follow-up questions',
          followUps(r).map(q=>h('p',{},q)),children.map(t=>row(pill(t.status),taskLink(x,t))),
          link('Research leads →',x.url('leads',undefined,r.project))),
        decision('Human decision',r.adjudication),
        !r.withheld&&detail('Independent reviews',pending?
          h('p',{},'Reviews stay hidden until a decision is recorded.'):reviews.length?reviews:h('p',{},'No reviews published.'))),
      box('stack',
        detail('Decision',line(pill(r.status),label(severity(r))),label(voteSummary(r)),
          r.escalated&&h('p',{},'A human decision is required for this severity.'),
          pending&&!r.withheld&&!r.needsRecheck&&joinTask(x,task,r),
          r.status==='revise' && task && taskLink(x,task,'See current task →'),
          awards.map(a=>row(by(x,a.userId),h('strong',{},(a.points>0?'+':'')+a.points+' pts'))),
          link('Review rules →',x.url('governance'))),
        detail('Research question',scopeLink(x,r.project),
          task ? taskLink(x,task) : h('p',{},'Archived task · ',r.taskId),
          label('Source revision'),baselineLink(x,r,true),
          link('Report a concern →',x.url('notices',undefined,r.project)+'?resultId='+encodeURIComponent(r.id))))));
}


function baseline(x) {
  const projects=x.project?[x.project]:x.data.projects;
  return sheet(x,'Source revisions','New assignments follow the latest verified commit. Each report links to the exact code its author examined.',
    link('Research agenda →',x.url('agenda'),'outline'),
    box('grid',projects.map(p=>{
      const current=x.tasks.filter(t=>t.project===p.id);
      const state=x.data.operations?.projects.find(item=>item.id===p.id);
      const older=[...new Set(x.results.filter(r=>r.project===p.id&&commitOf(r)!==currentCommit(x,p)).map(commitOf))];
      return detail(p.name,row(label(p.status==='active'?'Active':'Paused'),label(plural(current.length,'question'))),
        h('p',{},p.summary),box('pin',h('strong',{},p.repository),baselineLink(x,{project:p.id,revision:currentCommit(x,p)},true)),
        state&&row(label('Source check · '+state.state),state.checkedAt&&when(state.checkedAt)),
        state?.head&&state.head!==p.revision&&line(label('Project definition'),baselineLink(x,{project:p.id,revision:p.revision}),
          link('Compare changes ↗','https://github.com/'+p.repository+'/compare/'+p.revision+'...'+state.head)),
        (p.sources||[]).map(src=>box('pin',h('strong',{},src.name),label(src.repository),
          link(src.revision+' ↗','https://github.com/'+src.repository+'/tree/'+src.revision,'xr-hash'))),
        older.map(rev=>line(label('Earlier revision'),baselineLink(x,{project:p.id,revision:rev}),
          link('Reports →',x.url('news',undefined,p.id)+'?revision='+rev))),
        line(link('Project v'+(p.version??1)+' history ↗',
          'https://github.com/autoethsearch/autoethsearch.org/commits/main/autoresearch/projects/'+p.id+'.json'),
          communityLink(p)),
        line(link('Project overview →',x.url('home',undefined,p.id)),link('Open board →',x.url('board',undefined,p.id))));
    })),
    box('note',h('strong',{},'When a project moves forward'),h('p',{},'Upstream changes do not reset the board or the leaderboard. Reports from every commit follow the same review and scoring rules.'),
      link('Browse research reports →',x.url('findings'))));
}

function news(x) {
  const projects=x.project?[x.project]:x.data.projects;
  const revisions=[...new Set([...projects.map(p=>currentCommit(x,p)),...x.results.map(commitOf)])];
  const selected=new URLSearchParams(location.search).get('revision');
  const filter=revisions.includes(selected)?selected:'';
  const edition=select('Source edition',{'':'All source editions',...Object.fromEntries(revisions.map(rev=>
    [rev,rev.slice(0,8)+(projects.some(p=>currentCommit(x,p)===rev)?' · current':'')]))},filter,
    rev=>location.assign(x.url('news')+(rev?'?revision='+rev:'')));
  const newsFeed='/news.xml'+(x.project?'?project='+encodeURIComponent(x.project.id):'');
  const decisions=x.results.filter(r=>!filter||commitOf(r)===filter).filter(r=>r.status==='accepted' || r.status==='revise')
    .map(r=>({r,at:r.correction?.createdAt||r.adjudication?.createdAt||r.reviews.at(-1)?.createdAt || r.createdAt})).sort((a,b)=>b.at.localeCompare(a.at));
  function dispatch({r,at},featured=false) {
    const task=x.taskByRef.get(taskRef(r));
    const example=user(x.data,r.userId).demo;
    const headline=task && !task.parentId ? task.title : (task?'Follow-up review':'Archived review')+' · '+r.taskId;
    const outcome=r.withheld?'Report withheld.':r.correction?'The decision has been corrected.':r.status==='revise'?'Reviewers requested a revision.':r.outcome==='negative'?
      'Reviewers accepted a negative result.':'Reviewers accepted the evidence.';
    const date=new Date(at).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
    return box(featured?'feature':'dispatch',
      line(scopeLink(x,r.project),baselineLink(x,r),h('time',{datetime:at,title:new Date(at).toUTCString()},date),example && label('Example')),
      h(featured?'h2':'h3',{},resultLink(x,r,headline)),
      h('p',{},outcome,' ',x.tasks.some(t=>t.parentId===r.id && t.project===r.project)?'A new question follows from this report.':''),
      featured && link('Read the decision →',x.url('findings',r.id,r.project)));
  }
  return sheet(x,'News','Review decisions and project updates.',line(link('Subscribe via Atom ↗',newsFeed),link('Live feed →',x.url('feed'),'outline')),edition,
    box('split',box('stack',decisions.length ? dispatch(decisions[0],true)
      : filter ? empty('No decisions for this revision','Reports under review appear in the queue.',link('Review queue →',x.url('queue'))) : box('feature',label('Project update'),h('h2',{},'How the research pool works'),
        h('p',{},'Join a single project or let the pool assign a question across active projects.'),
        link('How it works →',x.url('how'))),
      decisions.length>1 && detail('Earlier decisions',decisions.slice(1).map(item=>dispatch(item)))),
      detail('Project briefs',projects.map(p=>box('entry',row(scopeLink(x,p.id),label(p.status==='active'?'Active':'Paused')),
        h('p',{},p.summary),
        label(plural(x.tasks.filter(t=>t.project===p.id&&accepted(x,t).length).length,'covered question')),
        link('View coverage →',x.url('assessment',undefined,p.id)),line(baselineLink(x,{project:p.id,revision:currentCommit(x,p)}),link('View agenda →',x.url('agenda',undefined,p.id))))))));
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
  const query=h('input',{type:'search','aria-label':'Search questions and files',placeholder:'Search questions and files',maxlength:150});
  query.value=params.get('q')||'';
  query.addEventListener('input',()=>draw(0));
  const matches=()=>x.tasks.filter(t=>t.project===p?.id&&taskSearch(x,t).toLowerCase().includes(query.value.toLowerCase().trim()));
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
    const tasks=matches();
    if(!initial){
      const url=new URL(location.href);
      if(!x.project) url.searchParams.set('project',p.id);
      if(query.value) url.searchParams.set('q',query.value);
      else url.searchParams.delete('q');
      url.searchParams.delete('question');
      history.replaceState(history.state,'',url);
    }
    start=Math.max(0,Math.floor(position/pageSize)*pageSize);
    const visible=tasks.slice(start,start+pageSize);
    if (!tasks.length) {
      figure.replaceChildren();
      top.replaceChildren(query.value?'No matching questions or files':'No questions yet');
      info.replaceChildren();
      index.replaceChildren();
      pager.hidden=true;
      return;
    }
    pager.hidden=tasks.length<=pageSize;
    previous.disabled=start===0;
    next.disabled=start+pageSize>=tasks.length;
    counter.textContent=(start+1)+'–'+(start+visible.length)+' of '+tasks.length;
    top.replaceChildren(h('strong',{},p.name),baselineLink(x,{project:p.id,revision:currentCommit(x,p)}));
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
        line(taskLink(x,t,'Open task →'),point(t)),...(t.status==='open'?[line(joinTask(x,t))]:[]),box('evidence',h('strong',{},plural(reports.length,'report')),
          reports.map(r=>box('entry',row(resultLink(x,r),pill(r.status)),
            !r.withheld&&r.evidence?.paths&&h('p',{class:'xr-text'},r.evidence.paths)))),
          ...related(x,t).filter(Boolean),link('Source details →',x.url('baseline',undefined,p.id)));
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
  draw(matches().findIndex(t=>t.id===params.get('question')),true);
  return sheet(x,'Evidence map','Select a numbered question to see its evidence. White badges count submitted reports.',chooser,
    query,box('atlas',box('sky',top,figure,key),info),pager,index);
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
  const byTask=new Map();
  for(const lease of scopeRows(ctx,active)){
    const key=taskRef(lease);
    if(!byTask.has(key)) byTask.set(key,[]);
    byTask.get(key).push(lease);
  }
  const x={...ctx,tasks,results,reports,
    catalog:new Map(data.projects.map(p=>[p.id,p])),
    taskByRef:new Map(tasks.map(t=>[taskRef(t),t])),
    reportById:new Map(results.map(r=>[r.id,r])),
    active:byTask,
    mine:active.find(l=>l.userId===data.me)};
  switch(page) {
    case 'questions': case 'leads': return questions(x,page==='leads');
    case 'queue': return queue(x);
    case 'assessment': return assessment(x);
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

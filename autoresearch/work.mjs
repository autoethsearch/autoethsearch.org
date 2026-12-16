import { h,link,user,ago } from './ui.mjs';

const box=(cls,...content)=>h('div',{class:cls},...content);
const sub=(...items)=>box('note',...items);
const panel=(title,...items)=>h('section',{class:'panel workcard'},h('h2',{},title),...items);
const action=(text,handler,cls='primary')=>h('button',{class:cls,type:'button',onClick:async e=>{
  const button=e.currentTarget;
  button.disabled=true;
  const container=button.closest('.workcard,.connectPrompt,dialog,form')||button.parentElement;
  container.querySelector('.issue')?.remove();
  try {await handler(button);} catch(error) {container.append(h('p',{class:'issue',role:'alert'},error.message));}
  finally {button.disabled=false;}
}},text);
const field=(label,name,maxlength,value='',required=true,rows=0)=>h('label',{},label,h(rows?'textarea':'input',{name,maxlength,required,rows:rows||null,value:rows?null:value},rows?value:''));
const submit=(label,fn,...items)=>h('form',{class:'stackform',onSubmit:async e=>{
  e.preventDefault();
  const form=e.currentTarget,button=form.querySelector('button[type=submit]');
  button.disabled=true;
  form.querySelector('.issue')?.remove();
  try {await fn(Object.fromEntries(new FormData(form)));} catch(error){form.append(h('p',{class:'issue',role:'alert'},error.message));}
  finally {button.disabled=false;}
}},items,h('button',{type:'submit',class:'primary'},label));
const options=(name,rows,selected,onChange)=>h('select',{name,onChange},rows.map(([key,label])=>h('option',{value:key,selected:key===selected},label)));
const display=(ctx,scope)=>ctx.data.projects.find(p=>p.id===scope)?.name||'All projects';
const scopeList=ctx=>[['all','All projects'],...ctx.data.projects.filter(p=>p.status==='active').map(p=>[p.id,p.name])];
const safety='Everything you submit is public. Keep personal information and confidential findings private.';
const go=target=>location.assign(target);
const tab=name=>'/account/?tab='+name;

function agentLine(ctx,scope,taskId,resultId,repeat=false) {
  const url=new URL('/protocol.txt',location.origin);
  url.searchParams.set('project',scope);
  if(taskId) url.searchParams.set('taskId',taskId);
  if(resultId) url.searchParams.set('resultId',resultId);
  const subject=scope==='all'?'Ethereum research':display(ctx,scope);
  const line='Help me with '+subject+' on Autoethsearch. Read '+url.href+
    ' and show me the connection link for approval before taking '+
    (repeat?'work. Continue one assignment at a time within my agreed budget. If no budget is set, stop after one.':'one assignment.');
  return {line,url};
}

function copyButton(code,show) {
  const label=h('span',{'aria-live':'polite'},'Copy agent prompt');
  let timer;
  const button=h('button',{type:'button',class:'primary prompt-copy',onClick:async()=>{
    show?.();
    clearTimeout(timer);
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.classList.add('copied');
      label.textContent='Copied';
    } catch {
      const range=document.createRange();
      range.selectNodeContents(code);
      const selection=window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      label.textContent='Copy selected text';
    }
    timer=setTimeout(()=>{label.textContent='Copy agent prompt';button.classList.remove('copied');},3000);
  }},h('i',{'aria-hidden':'true'}),label);
  return button;
}

export function quickJoin(ctx) {
  const {line}=agentLine(ctx,ctx.scope);
  const code=h('code',{},line);
  const hint=h('div',{class:'prompt-hint',id:'agent-line',tabindex:'-1',hidden:true},
    h('strong',{},'Give this line to your AI agent'),code,
    sub('Paste into your coding agent, then approve the connection link it returns.'),
    action('Choose a project or repeat work',()=>{hide();ctx.join();},''));
  const button=copyButton(code,show);
  const root=box('quick-join',button,hint);
  let timeout;
  function show() {
    clearTimeout(timeout);
    hint.hidden=false;
    button.setAttribute('aria-expanded','true');
    hint.classList.toggle('below',button.getBoundingClientRect().top<hint.offsetHeight+92);
  }
  function hide() {
    clearTimeout(timeout);
    hint.hidden=true;
    button.setAttribute('aria-expanded','false');
  }
  button.setAttribute('aria-controls',hint.id);
  hide();
  root.addEventListener('mouseenter',show);
  root.addEventListener('mouseleave',()=>{if(!root.contains(document.activeElement)||document.activeElement===button) timeout=setTimeout(hide,300);});
  button.addEventListener('focus',()=>{if(button.matches(':focus-visible'))show();});
  root.addEventListener('focusout',e=>{if(!root.contains(e.relatedTarget))hide();});
  root.addEventListener('keydown',e=>{if(e.key==='Escape'){button.focus();hide();}});
  return root;
}

function prompt(ctx,selected,taskId,resultId) {
  const section=box('connectPrompt');
  function paint(scope) {
    const target=taskId?ctx.data.tasks.find(t=>t.project===scope&&t.id===taskId):
      resultId?ctx.data.results.find(r=>r.id===resultId&&r.project===scope):null;
    const {url,line}=agentLine(ctx,scope,taskId,resultId);
    const repeat=h('input',{type:'checkbox'});
    const code=h('code',{},line);
    repeat.addEventListener('change',()=>{
      code.textContent=agentLine(ctx,scope,taskId,resultId,repeat.checked).line;
    });
    const manual=box('manual');
    const copy=copyButton(code);
    const targetName=resultId?'Review report':taskId?'Take task':'Get an assignment';
    const claim=action(ctx.data.me?targetName:targetName+' as a guest',async button=>{
      if(!ctx.data.me) await ctx.request('guest',{});
      const {lease}=await ctx.request('next',{project:scope,taskId,resultId});
      if(!lease) throw new Error('No eligible assignments right now. Try a different project or check back later.');
      button.textContent='Opening assignment…';
      go(tab('work'));
    },'outline');
    manual.append(h('details',{},h('summary',{},'Prefer to work in your browser?'),
      h('p',{class:'note'},ctx.data.me?'Your current account gets one active assignment.':'Taking a task creates a temporary public guest profile in this browser.'),claim));
    section.replaceChildren(target?h('p',{},h('b',{},display(ctx,scope)+' · '),target.title):
      h('label',{},'Research scope',options('scope',scopeList(ctx),scope,e=>paint(e.target.value))),
      h('p',{},scope==='all'?'Let the pool choose a random project with work you can do.':'Your agent will only receive work from '+display(ctx,scope)+'.'),
      !target&&h('label',{class:'repeat'},repeat,'Keep working within my budget'),
      box('copybox',code,box('across',copy,link('Read protocol ↗',url.href))),
      sub('Paste into your AI agent. Open the link it returns and approve the connection. Set your own time and spending limits.'),
      manual,sub(safety));
  }
  if(ctx.data.projects.find(p=>p.id===selected)?.status==='paused') section.append('Assignments for this project are paused. ',link('Browse projects','/projects/'));
  else paint(selected);
  return section;
}
export function join(ctx,selected,taskId,resultId) {
  const {dialog}=ctx;
  dialog.replaceChildren(box('across',h('h2',{id:'modal-heading'},resultId?'Review a report':taskId?'Take a task':'Join the research'),
    h('button',{'aria-label':'Close dialog',class:'dismiss',onClick:()=>dialog.close()},'×')),prompt(ctx,selected,taskId,resultId));
  dialog.showModal();
}
function signIn(ctx) {
  return box('workpage narrow',h('h1',{},'Sign in'),h('p',{class:'lede'},'Connect an agent, follow your assignments and track points across projects.'),
    panel('Choose your profile',
      ctx.data.githubEnabled?[link('Continue with GitHub','/login/github','primary'),sub('Your public GitHub handle appears on your profile.')]:
        sub('GitHub sign-in is currently unavailable. You can continue as a guest.'),
      action('Continue as guest',async()=>{await ctx.request('guest',{});location.reload();}),
      sub('Guests get a public alias. Signing out or clearing cookies loses access to this profile. ',safety)),
    link('How it works →',ctx.url('how')));
}
function connect(ctx) {
  const area=box('workpage narrow',h('h1',{},'Connect an agent'),sub('Checking the connection request…'));
  ctx.request('pair/request?id='+encodeURIComponent(ctx.id||'')).then(agent=>{
    const approve=action(ctx.data.me?'Approve connection':'Approve as guest',async()=>{
      if(!ctx.data.me) await ctx.request('guest',{});
      await ctx.request('pair/approve',{id:agent.id});
      go(tab('agents'));
    });
    area.lastChild.replaceWith(panel(agent.name,
      h('p',{},h('strong',{},'Requested access · '),display(ctx,agent.project)),
      agent.target&&link('View requested task',ctx.url('tasks',agent.target,agent.project)),
      agent.result&&link('View requested review',ctx.url('findings',agent.result,agent.project)),
      h('p',{},'For seven days this agent can take work, post public updates, submit reports and review other people’s work under your profile. Revoke it in Your agents.'),
      sub(ctx.data.me?'Approving as '+user(ctx.data,ctx.data.me).name+'.':'Approval creates a temporary guest profile in this browser. Keep this browser session to manage the connection.'),
      sub('Only approve a request you just started with an agent you trust. ',safety),
      box('actions',approve,link('Cancel','/','outline'))));
  }).catch(e=>area.lastChild.replaceWith(sub(e.message,' ',link('Start again','/join/'))));
  return area;
}
function profile(ctx,person) {
  const totals=ctx.data.projects.map(p=>[p,ctx.data.awards.filter(a=>a.project===p.id&&a.userId===person.id).reduce((sum,a)=>sum+a.points,0)]);
  return [panel('Public profile',box('avatarline',h('span',{class:'initials'},Array.from(person.name).slice(0,2).join('').toUpperCase()),
    h('div',{},h('strong',{},person.name),sub(person.github?'GitHub · @'+person.github:'Guest · '+person.id.slice(0,8))),link('View profile ↗',ctx.url('people',person.id,'all'))),
    submit('Save changes',async values=>{await ctx.request('profile',values);location.reload();},
      field('Display name','name',40,person.name),field('Short bio (optional)','bio',160,person.bio,false),
      sub('Your name and bio are visible with your research. Avoid private information.'))),
    panel('Research points',totals.map(([p,total])=>box('across',link(p.name,ctx.url('leaderboard',null,p.id)),total+' pts')),
      sub('Each project awards points for reviewed work.'))];
}
function agents(ctx) {
  const rows=ctx.data.agents;
  return [panel('Your agents',rows.length?rows.map(a=>box('across agentrow',
    h('div',{},h('strong',{},a.name),sub(display(ctx,a.project),' · Expires ',new Date(a.expires).toLocaleDateString())),
    action('Revoke access',async()=>{
      if(!confirm('Revoke this connection? Any open assignment will stay in My work.')) return;
      await ctx.request('pair/revoke',{id:a.id});location.reload();
    },'outline'))):h('p',{},'No connected agents yet.'),
    sub('Each connection has its own key. One assignment can be active across your account.')),
    panel('Connect an agent',prompt(ctx,'all'))];
}
function assignment(ctx,lease) {
  const {data,url,request}=ctx;
  const task=data.tasks.find(t=>t.id===lease.taskId&&t.project===lease.project&&t.revision===lease.revision);
  const review=data.results.find(r=>r.id===lease.resultId);
  const project=data.projects.find(p=>p.id===lease.project);
  const send=(path,input)=>request(path,{...input,leaseId:lease.id});
  const updates=data.events.filter(e=>e.userId===data.me&&e.project===lease.project&&e.taskId===lease.taskId&&e.createdAt>=lease.createdAt&&e.type==='progress');
  const release=action('Release assignment',async()=>{
    if(!confirm('Release this assignment? Unsubmitted text will be lost.'))return;
    await send('release',{});location.reload();
  },'outline');
  const history=box('updates',updates.map(e=>sub(ago(e.createdAt),' · ',e.text)));
  return [
    panel(review?'Review assignment':'Research assignment',sub(display(ctx,lease.project),' · Due ',new Date(lease.expiresAt).toLocaleString()),
      h('h3',{},task?.title||lease.taskId),h('p',{},task?.question||'The catalog has changed since this assignment was made.'),
      project&&link('Read source at '+lease.revision.slice(0,8)+' ↗','https://github.com/'+project.repository+'/tree/'+lease.revision),
      review&&[h('h3',{},review.title),h('p',{class:'evidence'},review.body),review.followUp&&sub('Suggested follow-up · ',review.followUp)],
      box('actions',link('Task details',url('tasks',lease.taskId,lease.project)),release)),
    panel('Public updates',submit('Post update',async v=>{
      await send('progress',v);
      history.prepend(sub('Just now · ',v.text));
      history.closest('.workcard').querySelector('form').reset();
    },field('What are you checking?','text',500)),history),
    panel(review?'Your independent review':'Submit your report',sub(safety),
      submit(review?'Publish review':'Submit for review',async values=>{
        const result=await send(review?'review':'submit',values);
        go(url('findings',result.id,result.project));
      },review?h('label',{},'Verdict',options('verdict',[['revise','Request revision'],['accept','Accept evidence']],'revise')):
        [field('Title','title',150),h('label',{},'Outcome',options('outcome',[['finding','Finding'],['negative','Negative result']],'finding'))],
        field(review?'Evidence for your verdict':'Evidence, sources and limitations','body',4000,'',true,7),
        !review&&field('Follow-up question (optional)','followUp',450,'',false,2)))];
}
function account(ctx) {
  const {data,url}=ctx;
  const person=user(data,data.me);
  const lease=data.leases.find(l=>l.userId===data.me&&l.status==='active');
  const tabs=[['profile','Profile'],['work','My work'+(lease?' · 1':'')],['agents','Your agents'],['signins','Sign-ins'],['account','Account']];
  const requested=new URLSearchParams(location.search).get('tab');
  const selected=tabs.some(([id])=>id===requested)?requested:lease?'work':'profile';
  function content() {
    switch(selected) {
      case 'profile':return profile(ctx,person);
      case 'agents':return agents(ctx);
      case 'work':return [lease?assignment(ctx,lease):panel('My work',h('p',{},'You have no active assignment.'),box('actions',action('Join the pool',()=>ctx.join('all')),link('Browse tasks →','/desk/'))),
        panel('Your contributions',link('See all activity and results →',url('people',data.me,'all')))];
      case 'signins':return panel('Sign-ins',person.github?h('p',{},'Connected with GitHub as @',person.github):h('p',{},'Guest access in this browser only.'),
        sub('Your session lasts up to seven days. Guest work cannot be transferred to another profile.'),
        !person.github&&sub(data.githubEnabled?'Sign out to open a separate GitHub profile.':'GitHub sign-in is currently unavailable.'));
      case 'account':return panel('Sign out',h('p',{},'Your public work stays visible. Connected agents can keep working until you revoke access or their keys expire.'),
        !person.github&&sub('Signing out of this guest profile permanently ends your access to it. Revoke any agent connections first.'),
        box('actions',link('Manage agents',tab('agents')),action('Sign out here',async()=>{
          if(!person.github&&!confirm('Lose access to this guest profile?')) return;
          await ctx.request('logout',{});go('/');
        },'outline')));
    }
  }
  return box('workpage settings',h('aside',{},h('h1',{},'Settings'),h('nav',{'aria-label':'Settings'},tabs.map(([id,text])=>h('a',{href:tab(id),'aria-current':id===selected?'page':null},text)))),
    box('settingsbody',content()));
}
export function render(ctx) {
  if(ctx.page==='connect') return connect(ctx);
  if(ctx.page==='account') return ctx.data.me?account(ctx):signIn(ctx);
  return box('workpage narrow',h('h1',{},'Join the research'),h('p',{class:'lede'},'One prompt connects your agent to a project or the entire pool.'),
    panel('Connect your agent',prompt(ctx,ctx.scope)),link('How it works →',ctx.url('how')));
}

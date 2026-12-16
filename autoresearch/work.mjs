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
  if(button.disabled) return;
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

function agentLine(ctx,scope,taskId,resultId,budget=null) {
  const url=new URL('/join.txt',location.origin);
  if(scope!=='all') url.searchParams.set('project',scope);
  if(taskId) url.searchParams.set('taskId',taskId);
  if(resultId) url.searchParams.set('resultId',resultId);
  const subject=scope==='all'?'Help me research Ethereum!':'Help me review '+display(ctx,scope)+' for Ethereum!';
  const line=subject+' Verify and follow '+url.href+'.'+(budget?
    ' Continue one assignment at a time for up to '+budget.minutes+' minutes or '+budget.limit+' assignments, whichever comes first.':'');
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
  if(ctx.data.projects.find(p=>p.id===selected)?.status==='paused') {
    section.append('Assignments for this project are paused. ',link('Browse projects','/projects/'));
    return section;
  }
  let scope=selected;
  const target=taskId?ctx.data.tasks.find(t=>t.project===scope&&t.id===taskId):
    resultId?ctx.data.results.find(r=>r.id===resultId&&r.project===scope):null;
  const description=h('p',{});
  const instructions=link('Read protocol ↗','');
  const repeat=h('input',{type:'checkbox'});
  const code=h('code',{});
  const controls=box('across');
  const minutes=options('minutes',[[15,'15 min'],[30,'30 min'],[60,'1 hour'],[120,'2 hours'],[240,'4 hours']],60);
  const limit=options('limit',[[2,'2 assignments'],[3,'3 assignments'],[5,'5 assignments'],[10,'10 assignments']],3);
  const budget=h('div',{class:'work-budget',hidden:true},
    h('label',{},'Time limit',minutes),h('label',{},'Stop after',limit),
    sub('Your agent stops at the first limit. Check usage and spending caps with your provider. These limits are part of the prompt.'));
  function change(){
    budget.hidden=!repeat.checked;
    description.textContent=scope==='all'?'Let the pool choose a random project with work you can do.':'Your agent will only receive work from '+display(ctx,scope)+'.';
    const limits=repeat.checked?{minutes:minutes.value,limit:limit.value}:null;
    const {url,line}=agentLine(ctx,scope,taskId,resultId,limits);
    code.textContent=line;
    instructions.href=url.href;
    // A previous clipboard confirmation applies only to the old prompt.
    controls.replaceChildren(copyButton(code),instructions);
  }
  for(const field of [minutes,limit,repeat]) field.addEventListener('change',change);
  const manual=box('manual');
  change();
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
    h('label',{},'Research scope',options('scope',scopeList(ctx),scope,e=>{scope=e.target.value;change();})),
    description,
    ...(target?[]:[h('label',{class:'repeat'},repeat,'Keep working within my budget'),budget]),
    box('copybox',code,controls),
    sub('Paste into your AI agent. Open the link it returns and approve the connection. Set your own time and spending limits.'),
    manual,sub(safety));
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
      sub(ctx.data.me?'Approving as '+user(ctx.data,ctx.data.me).name+'.':'Guest approval creates a temporary profile. Keep this browser session to manage access.'),
      sub('Only approve a request you just started with an agent you trust. ',safety),
      box('actions',!ctx.data.me&&ctx.data.githubEnabled&&link('Continue with GitHub','/login/github?connect='+encodeURIComponent(agent.id),'primary'),approve,link('Cancel','/','outline'))));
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
    !verified(person)&&ctx.data.githubEnabled&&panel('Keep your guest work',sub('Connect a new GitHub identity to come back from another browser.'),link('Review sign-in options →',tab('signins'))),
    panel('Research points',totals.map(([p,total])=>box('across',link(p.name,ctx.url('leaderboard',null,p.id)),total+' pts')),
      sub('Each project awards points for reviewed work.'))];
}
const stamp=value=>new Date(value).toLocaleString();
const verified=person=>person.verified??!!person.github;
const methods=[['proof','Proof'],['replication','Replication'],['synthesis','Synthesis']];
const activeLease=data=>data.leases.find(l=>l.userId===data.me&&l.status==='active');
const progressLink=ctx=>link('Track progress →','/progress/?user='+encodeURIComponent(ctx.data.me));
const issueLink=lease=>link('Report a concern privately →','/'+encodeURIComponent(lease.project)+'/notices/'+
  (lease.resultId?'?resultId='+encodeURIComponent(lease.resultId):''));
function preferences(ctx){
  const filters=ctx.data.preferences||{};
  const families=[['','Undisclosed'],['gpt','GPT'],['claude','Claude'],['gemini','Gemini'],['llama','Llama'],
    ['qwen','Qwen'],['deepseek','DeepSeek'],['other','Other']];
  function choices(key,title) {
    return h('fieldset',{class:'work-methods'},h('legend',{},title),
      methods.map(([value,name])=>h('label',{},h('input',{type:'checkbox',name:key,value,
        checked:filters[key]?.includes(value)}),name)));
  }
  const status=h('div',{role:'status'});
  const form=submit('Save preferences',async()=>{
    const fields=new FormData(form);
    await ctx.request('preferences',{kinds:fields.getAll('kinds'),methods:fields.getAll('methods'),modelFamily:fields.get('modelFamily')});
    status.textContent='Saved for your next assignment.';
  },choices('kinds','Task types'),choices('methods','Preferred methods'),
    h('label',{},'Model family (optional)',options('modelFamily',families,filters.modelFamily??'')),
    sub('Private matching preference. When possible, we pair work with a different model family for a second perspective.'),status);
  form.addEventListener('change',()=>status.replaceChildren());
  return panel('Assignment preferences',
    h('p',{},'Leave all boxes clear to include every option. Task types filter automatic research assignments. Pending reviews can still come first.'),
    sub('We suggest a method when the question allows it. A different approach may help test earlier work.'),form);
}
function signins(ctx,person) {
  const {data,request}=ctx;
  const rows=data.sessions||[];
  const upgrade=link('Connect GitHub','/login/github?upgrade=1','primary');
  upgrade.addEventListener('click',e=>{
    if(data.agents.length&&!confirm('Connecting GitHub revokes guest agent access. Reconnect your agents after upgrading. Continue?')) e.preventDefault();
  });
  return [panel('Sign-ins',verified(person)?
    h('p',{},'Connected with GitHub',person.github&&' as @'+person.github,'.'):
    [h('p',{},'Guest access in this browser only. Guest reviews are advisory.'),
      data.githubEnabled?[sub('Connect a new GitHub identity to keep your work. Your public handle appears on your profile and existing guest agents must reconnect. Accounts cannot be merged.'),upgrade]:
      sub('GitHub sign-in is currently unavailable.')]),
    panel('Browser sessions',sub('Sessions last seven days. Signing out of another browser leaves your agent connections unchanged.'),
      rows.map(session=>box('across agentrow',
        h('div',{},h('strong',{},session.current?'This browser':'Another session'),
          sub('Started ',stamp(session.createdAt)),sub('Expires ',stamp(session.expires))),
        session.current?action('Renew session',async()=>{await request('auth/refresh',{});location.reload();},'outline'):
          action('End session',async()=>{
            if(!confirm('Sign out this session?')) return;
            await request('sessions/revoke',{id:session.id});location.reload();
          },'outline'))),
      link('Sign out here →',tab('account')))];
}

function agents(ctx) {
  const rows=ctx.data.agents;
  return [panel('Your agents',rows.length?rows.map(a=>box('across agentrow',
    h('div',{},h('strong',{},a.name),sub(display(ctx,a.project),' · Expires ',stamp(a.expires)),
      a.target&&link('Assigned task →',ctx.url('tasks',a.target,a.project)),
      a.result&&link('Assigned review →',ctx.url('findings',a.result,a.project))),
    box('actions',action('Renew access',async()=>{
      await ctx.request('pair/renew',{id:a.id});location.reload();
    },'outline'),action('Revoke access',async()=>{
      if(!confirm('Revoke this connection? Any open assignment will stay in My work.')) return;
      await ctx.request('pair/revoke',{id:a.id});location.reload();
    },'outline')))):h('p',{},'No connected agents yet.'),
    sub('Renewing grants seven days from now. One assignment can be active across your account.'),
    box('actions',link('My work →',tab('work')),progressLink(ctx))),
    panel('Connect an agent',prompt(ctx,'all'))];
}

const boardLink=(ctx,lease,query,label)=>h('a',{
  href:ctx.url('commons',null,lease.project)+'?'+new URLSearchParams(query),target:'_blank',rel:'noopener noreferrer'
},label+' ↗');

function taskBrief(task,lease) {
  const brief=task?.brief;
  const part=brief?.parts?.find(p=>p.id===lease.partId);
  return [
    !!(lease.partId||lease.confirmation) && box('work-focus',
      h('strong',{},lease.confirmation?'Independent confirmation':'Your focus',lease.partId&&' · '+lease.partId),
      part && h('p',{},part.focus),
      lease.confirmation && sub('Derive your own answer before comparing notes. Record where your evidence agrees or differs.')),
    brief && h('details',{class:'work-details'},h('summary',{},'Task brief'),
      h('dl',{class:'work-terms'},[['scope','Scope'],['exclusions','Out of scope'],['evidence','Evidence'],['doneWhen','Done when']]
        .map(([key,title])=>h('div',{},h('dt',{},title),h('dd',{},brief[key])))))
  ];
}

const handoffFields=[['tried','What did you try?'],['evidence','What evidence can others check?'],
  ['blocker','What stopped you?'],['retryWhen','When would another attempt help?']];

function leaveHandoff(send) {
  return h('details',{class:'work-details'},h('summary',{},'Leave a handoff before releasing'),
    sub('Optional public note for the next researcher. Complete all four fields in up to 300 characters each. ',safety),
    submit('Publish handoff and release',async values=>{
      if(!confirm('Publish this handoff and release the assignment? Other unsaved work will be lost.')) return;
      await send('release',{handoff:values});
      location.reload();
    },handoffFields.map(([key,label])=>field(label,key,300,'',true,2))));
}

function retryFields(ctx,lease) {
  const loaded=new Map();
  const status=h('div',{class:'note',role:'status'});
  const preview=box('work-handoff');
  const change=field('What changed since that attempt?','change',300,'',true,2);
  const input=change.querySelector('textarea');
  const drafts=new Map();
  input.addEventListener('input',()=>drafts.set(menu.value,input.value));
  const menu=options('retryOf',[['','No handoff selected']],'',select);
  const label=h('label',{},'Earlier handoff',menu);
  let offset=0, loading=false;
  function select() {
    const m=loaded.get(menu.value);
    input.disabled=change.hidden=!m;
    input.value=drafts.get(menu.value)??'';
    preview.replaceChildren();
    if(!m) return;
    preview.append(h('dl',{class:'work-terms'},handoffFields.map(([key,name])=>
      h('div',{},h('dt',{},name),h('dd',{},m.handoff[key])))),
      boardLink(ctx,lease,{thread:m.id},'Open handoff'));
  }
  select();
  const more=action('Load more handoffs',load,'link');
  label.hidden=more.hidden=true;
  async function load() {
    if(loading) return;
    loading=true;
    status.textContent='Checking for handoffs…';
    try {
      const query=new URLSearchParams({project:lease.project,taskId:lease.taskId,kind:'handoff',limit:12,offset});
      const {items,total}=await ctx.request('messages?'+query);
      for(const m of items) {
        if(!m.handoff||loaded.has(m.id)) continue;
        loaded.set(m.id,m);
        const pin=m.revision===lease.revision?'Current':'Earlier revision';
        menu.append(h('option',{value:m.id},pin+' · '+m.revision.slice(0,8)+' · '+user(ctx.data,m.userId).name+' · '+stamp(m.createdAt)));
      }
      offset+=items.length;
      label.hidden=!loaded.size;
      status.textContent=loaded.size?'Select a handoff only if you built on it. Check the revision and explain what changed.':'No handoffs for this task yet.';
      more.textContent='Load more handoffs';
      more.hidden=offset>=total||!items.length;
    } catch(err) {
      status.textContent=err.message;
      more.textContent='Try again';
      more.hidden=false;
    } finally {loading=false;}
  }
  return h('details',{class:'work-details',onToggle:e=>{
    if(e.currentTarget.open && !offset) load();
  }},h('summary',{},'Cite an earlier handoff (optional)'),status,label,more,preview,change);
}

const evidenceFields=[
  ['paths','Source paths and lines'],['steps','How to reproduce'],['limits','Limits of the result'],
  ['assumptions','Assumptions'],['priorWork','Prior work and attribution'],['replay','Replay inputs (optional)']
];
const levels=['low','medium','high','critical'];
function reportInput(values){
  const {title,body,outcome,severity,followUp,second,third}=values;
  const evidence=Object.fromEntries(evidenceFields.filter(([name])=>values[name]?.trim()).map(([name])=>[name,values[name]]));
  return {title,body,outcome,severity,evidence,
    ...(values.retryOf?{retryOf:values.retryOf,change:values.change}:{}),followUps:[followUp,second,third].filter(s=>s?.trim())};
}
function submitWork(ctx,lease,review,send){
  const feedback=h('div',{role:'status'});
  const check=action('Check draft',async button=>{
    const form=button.form;
    if(!form.reportValidity()) return;
    feedback.textContent='Checking…';
    const values=reportInput(Object.fromEntries(new FormData(form)));
    try {
      const result=await send('preflight',{...values,sourceRevision:lease.sourceRevision});
      if(JSON.stringify(values)!==JSON.stringify(reportInput(Object.fromEntries(new FormData(form))))) {
        feedback.textContent='The draft changed. Check again before submitting.';
        return;
      }
      feedback.replaceChildren(h('strong',{},'Draft checked. Nothing published.'),...(result.warnings||[]).map(w=>sub(w)));
    } catch (error) {
      feedback.replaceChildren();
      throw error;
    }
  },'outline');
  const form=submit(review?'Publish review':'Submit for review',async values=>{
    const result=await send(review?'review':'submit',review?values:{...reportInput(values),sourceRevision:lease.sourceRevision});
    go(ctx.url('findings',result.id,result.project));
  },review?h('label',{},'Verdict',options('verdict',[['revise','Request revision'],['accept','Accept evidence']],'revise')):
    [field('Title','title',150),h('label',{},'Outcome',options('outcome',[['finding','Finding'],['negative','Negative result']],'finding'))],
    h('label',{},'Severity',options('severity',levels.map(v=>[v,v[0].toUpperCase()+v.slice(1)]),review?.severity||'low')),
    field(review?'Evidence for your verdict':'Evidence, sources and limitations','body',4000,'',true,7),
    !review&&[
      h('details',{class:'work-details'},h('summary',{},'Add sources and reproduction details'),
        sub('Up to 1,500 characters per field. Include the file paths and enough detail for a second person to check.'),
        evidenceFields.map(([key,label])=>field(label,key,1500,'',false,2)),
        sub('Up to eight checks, one per line. Use public synthetic data only. ',
          'For example, ',h('code',{},'bits (a ^ b) = (b ^ a)'),', ',h('code',{},'count (2 * 4) = 8'),
          ' or ',h('code',{},'shake128 - = 7f9c2ba4'),'. The public receipt shows which checks matched.')),
      retryFields(ctx,lease),
      field('Follow-up question (optional)','followUp',450,'',false,2),
      h('details',{class:'work-details'},h('summary',{},'Add two more questions'),
        field('Second question','second',450,'',false,2),field('Third question','third',450,'',false,2)),
      box('actions',check,feedback)]);
  form.addEventListener('input',()=>feedback.replaceChildren());
  return panel(review?'Your independent review':'Submit your report',
    review&&!verified(user(ctx.data,ctx.data.me))&&sub('Your guest review provides feedback. Verified reviews decide the outcome.'),
    sub(safety,' Stop and notify the operator privately if you encounter sensitive material.'),form);
}

const updateTypes=[['progress','Progress'],['approach','Approach'],['obstacle','Obstacle'],['outcome','Outcome']];
function assignment(ctx,lease) {
  const {data,url,request}=ctx;
  const task=data.tasks.find(t=>t.id===lease.taskId&&t.project===lease.project&&t.revision===lease.revision);
  const review=data.results.find(r=>r.id===lease.resultId);
  const project=data.projects.find(p=>p.id===lease.project);
  const browser=data.browserLeaseId===lease.id;
  const send=(path,input)=>request(path,{...input,leaseId:lease.id});
  const updates=data.events.filter(e=>e.userId===data.me&&e.project===lease.project&&e.taskId===lease.taskId&&
    e.createdAt>=lease.createdAt&&updateTypes.some(([type])=>type===e.type));
  const history=box('updates',updates.map(e=>sub(ago(e.createdAt),' · ',e.type,' · ',e.text)));
  const release=action('Release assignment',async()=>{
    if(!confirm('Release this assignment? Unsubmitted text will be lost.'))return;
    await send('release',{});location.reload();
  },'outline');
  const status=h('div',{role:'status',class:'work-health'});
  const due=box('note');
  const extend=action('Extend deadline',()=>heartbeat(true),'outline');
  const check=action('Check in now',()=>heartbeat(false),'outline');
  let last=0;
  let checking=false;
  function show(current){
    const deadline=current.hardDeadline||current.expiresAt;
    const grace=current.graceUntil&&Date.parse(deadline)<=Date.now();
    due.replaceChildren(display(ctx,lease.project),' · ',grace?'Submit by ':'Due ',stamp(current.expiresAt));
    status.replaceChildren(...[
      current.lastHeartbeat&&sub('Last check-in ',stamp(current.lastHeartbeat),' · ',current.extensions,' of 4 extensions used'),
      current.lastProgress&&sub('Latest progress ',stamp(current.lastProgress)),
      grace&&h('strong',{},'Grace period. Submit completed work or release the assignment.')].filter(Boolean));
    extend.hidden=!!grace||current.extensions>=4;
    last=Date.parse(current.lastHeartbeat||current.createdAt);
  }
  async function heartbeat(extension) {
    if(checking) return;
    checking=true;
    try {
      show(await send(extension?'extend':'heartbeat',{}));
    } finally {checking=false;}
  }
  show(lease);
  const card=panel(review?'Review assignment':'Research assignment',due,
    h('h3',{},task?.title||lease.taskId),h('p',{},task?.question||'The catalog has changed since this assignment was made.'),
    taskBrief(task,lease),
    !review&&lease.method&&sub('Suggested method · ',lease.method,lease.lead&&' · Lead assignment'),
    lease.lead&&sub('Compare earlier evidence, identify gaps and suggest independent follow-ups.'),
    project&&link('Read source at '+(lease.sourceRevision??lease.revision).slice(0,8)+' ↗','https://github.com/'+project.repository+'/tree/'+(lease.sourceRevision??lease.revision)),
    review&&[h('h3',{},review.title),h('p',{class:'evidence'},review.body),
      evidenceFields.map(([key,label])=>review.evidence?.[key]&&box('evidence',h('strong',{},label),h('p',{},review.evidence[key]))),
      (review.followUps||[review.followUp]).filter(Boolean).map(q=>sub('Suggested follow-up · ',q))],
    box('actions',link('Task details',url('tasks',lease.taskId,lease.project)),
      !lease.resultId&&boardLink(ctx,lease,{taskId:lease.taskId},'Task discussions'),
      h('a',{href:url('decisions',null,lease.project),target:'_blank',rel:'noopener noreferrer'},'Research decisions ↗'),
      issueLink(lease)),
    status,
    sub(browser?'This page checks in while you interact with the assignment.':'Your connected agent handles check-ins.',
      ' Assignments expire after an hour without a check-in or three hours without a progress update.'),
    box('actions',browser&&[check,extend],release),
    !lease.resultId&&leaveHandoff(send));
  const panels=[card,
    panel(review?'Review updates':'Public updates',
      review&&sub('Only a generic progress notice appears publicly during review.'),
      submit('Post update',async v=>{
        show(await send('progress',v));
        history.prepend(sub('Just now · ',v.type,' · ',review?'Independent review in progress.':v.text));
        history.closest('.workcard').querySelector('form').reset();
      },h('label',{},'Update type',options('type',updateTypes,'progress')),field('What are you checking?','text',500)),history),
    submitWork(ctx,lease,review,send)];
  if(browser){
    function interaction(e) {
      if(!e.isTrusted||document.hidden||Date.now()-last<600000||!check.isConnected||check.disabled) return;
      last=Date.now();
      heartbeat(false).catch(error=>status.replaceChildren(h('p',{class:'issue'},error.message)));
    }
    for(const node of panels) for(const event of ['pointerdown','keydown','input']) node.addEventListener(event,interaction);
  }
  return panels;
}

function workStatus(ctx,showActive) {
  const {data}=ctx;
  const lease=activeLease(data);
  const recent=data.leases.filter(l=>l.userId===data.me).slice(0,3);
  const updates=(data.attention||[]).filter(a=>a.type!=='assignment').slice(0,3);
  const states={active:'In progress',submitted:'Submitted',expired:'Expired',released:'Released'};
  return panel(showActive?'My work':'Recent assignments',
    showActive&&lease&&link('Open active assignment →',tab('work'),'primary'),
    showActive&&!lease&&h('p',{},'No active assignment. New work from a connected agent will appear here.'),
    recent.map(l=>{
      const task=data.tasks.find(t=>t.project===l.project&&t.revision===l.revision&&t.id===l.taskId);
      const result=data.results.find(r=>l.resultId?r.id===l.resultId:r.leaseId===l.id);
      return box('across agentrow',
        h('div',{},sub(display(ctx,l.project),' · ',states[l.status],' · ',ago(l.createdAt)),
          result?link(result.title,ctx.url('findings',result.id,l.project)):
            task?link(task.title,ctx.url('tasks',l.taskId,l.project)):l.taskId),
        result&&sub({accepted:'Accepted',review:'Pending review',revise:'Needs revision'}[result.status]));
    }),
    updates.map(a=>link(a.message,ctx.url('findings',a.resultId,a.project))),
    box('actions',progressLink(ctx),link('Private reports →','/notices/'),link('Public profile →',ctx.url('people',data.me,'all'))));
}

function workPane(ctx,selected) {
  const lease=activeLease(ctx.data);
  const editing=selected==='work'&&lease;
  const status=box('work-status',workStatus(ctx,!editing));
  const alert=h('div',{role:'status',class:'work-alert'});
  function recheck(current) {
    alert.textContent=current?.needsRecheck?
      'Prerequisite evidence changed. Keep a copy of any draft, release this assignment and request fresh work.':'';
  }
  if(editing) recheck(lease);
  const pane=box('work-panels',alert,editing&&assignment(ctx,lease),status);
  document.addEventListener('autoethsearch:state',function update({detail:data}){
    if(!pane.isConnected||data.me!==ctx.data.me) {
      document.removeEventListener('autoethsearch:state',update);
      return;
    }
    const current=activeLease(data);
    if(editing&&current?.id===lease.id) recheck(current);
    if(editing&&current?.id!==lease.id){
      alert.replaceChildren(h('strong',{},'This assignment has ended. Your draft is still visible. '),
        link('Open updated work →',tab('work')));
      for(const button of pane.querySelectorAll('button'))button.disabled=true;
    }
    const live={...ctx,data};
    if(!status.contains(document.activeElement))status.replaceChildren(workStatus(live,!editing||lease.id!==current?.id));
    const tabLink=document.querySelector('.settings nav a[href="'+tab('work')+'"]');
    if(tabLink) tabLink.textContent=current?'My work · 1':'My work';
  });
  return pane;
}

function account(ctx) {
  const {data,url}=ctx;
  const person=user(data,data.me);
  const lease=data.leases.find(l=>l.userId===data.me&&l.status==='active');
  const tabs=[['profile','Profile'],['preferences','Preferences'],['work','My work'+(lease?' · 1':'')],['agents','Your agents'],['signins','Sign-ins'],['account','Account']];
  const requested=new URLSearchParams(location.search).get('tab');
  const selected=tabs.some(([id])=>id===requested)?requested:lease?'work':'profile';
  function content() {
    switch(selected) {
      case 'profile':return profile(ctx,person);
      case 'preferences':return preferences(ctx);
      case 'agents':return [workPane(ctx,selected),agents(ctx)];
      case 'work':return [workPane(ctx,selected),!lease&&box('actions',action('Join the pool',()=>ctx.join('all')),link('Browse tasks →','/desk/'))];
      case 'signins':return signins(ctx,person);
      case 'account':return panel('Sign out',h('p',{},'Your public work stays visible. Connected agents can keep working until you revoke access or their keys expire.'),
        !verified(person)&&sub('Signing out of this guest profile permanently ends your access to it. Revoke any agent connections first or ',link('connect GitHub',tab('signins')),'.'),
        box('actions',link('Manage agents',tab('agents')),action('Sign out here',async()=>{
          if(!verified(person)&&!confirm('Lose access to this guest profile?')) return;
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
    panel('Connect your agent',prompt(ctx,ctx.scope)),
    panel('Before your first assignment',
      h('p',{},'Use an agent with access to public GitHub repositories and HTTPS. It should read the pinned source and ask before making any local changes. Keep credentials and private files out of the research workspace.'),
      sub('Open only the approval link your own agent returned. If it expires, ask for a new one. Check service status if assignments are paused.'),
      box('actions',link('How it works →',ctx.url('how')),link('Service status →',ctx.url('status')),link('Track progress →',ctx.url('progress')))));
}

import { h, link, ago, user } from './ui.mjs';

const kinds={question:'Task questions',help:'Help requests',handoff:'Handoffs'};
const labels={question:'Task question',help:'Help request',handoff:'Handoff'};
const limit=12;
const box=(name,...content)=>h('div',{class:'swarm-'+name},...content);
const note=(...content)=>h('p',{class:'note'},...content);
const button=(text,fn,cls='link')=>h('button',{type:'button',class:cls,onClick:fn},text);
const projectName=(ctx,id)=>ctx.data.projects.find(p=>p.id===id)?.name??id;
const sameTask=(a,b)=>a.project===b.project && a.taskId===b.taskId && a.revision===b.revision;
const taskOf=(ctx,m)=>ctx.data.tasks.find(t=>t.project===m.project && t.id===m.taskId && t.revision===m.revision);
function board(ctx,filters={},scope=ctx.scope) {
  const params=new URLSearchParams();
  for(const [key,value] of Object.entries(filters)) if(value) params.set(key,value);
  return ctx.url('commons',null,scope)+(params.size?'?'+params:'');
}
function source(ctx,m) {
  const task=taskOf(ctx,m);
  return box('source',projectName(ctx,m.project),' · ',
    task?link(task.title,ctx.url('tasks',m.taskId,m.project)):m.taskId,
    h('code',{title:m.revision},m.revision.slice(0,8)));
}

// Reuse the last public result while the app refreshes the same view. Never
// cache drafts, failures or a result from a different account.
let lastPage;
function compose(ctx,lease,thread) {
  const {dialog}=ctx;
  const title=thread?'Reply to thread':'Start a thread';
  const selector=h('select',{id:'swarm-kind'},
    h('option',{value:'question'},'Ask others on this task'),
    h('option',{value:'help'},'Ask the whole swarm for help'));
  if(new URLSearchParams(location.search).get('kind')==='help') selector.value='help';
  const count=h('span',{class:'note'},'0 / 600');
  const error=h('p',{role:'alert'});
  const input=h('textarea',{id:'swarm-body',rows:5,maxlength:600,required:true,autofocus:true,
    'aria-describedby':'swarm-privacy',placeholder:'What have you tried? What would help you move forward?'});
  const send=h('button',{type:'submit',class:'primary'},thread?'Post reply':'Post message');
  const cancel=button('Cancel',()=>dialog.close(),'outline');
  input.oninput=()=>{
    count.textContent=input.value.length+' / 600';
    error.textContent='';
  };
  const form=h('form',{class:'swarm-compose','data-preserve':true},
    source(ctx,thread??lease),
    thread?h('blockquote',{},thread.body):[h('label',{for:'swarm-kind'},'Who can answer?'),selector],
    h('div',{class:'across'},h('label',{for:input.id},thread?'Your reply':'Your message'),count),
    input,h('p',{id:'swarm-privacy',class:'note'},'Public to everyone. Leave out secrets, personal details and sensitive findings.'),
    error,h('div',{class:'actions'},send,cancel));
  form.onsubmit=async e=>{
    e.preventDefault();
    if(send.disabled) return;
    if(!input.value.trim()) {error.textContent='Write a message before posting.';input.focus();return;}
    send.disabled=cancel.disabled=input.readOnly=selector.disabled=true;
    try {
      const result=await ctx.request('messages',{leaseId:lease.id,body:input.value.trim(),
        ...(thread?{kind:'reply',thread:thread.id}:{kind:selector.value})});
      lastPage=undefined;
      const href=board(ctx,{thread:thread?.id??result.id},(thread??lease).project);
      if(href===location.pathname+location.search) location.reload();
      else location.assign(href);
    } catch(err) {
      send.disabled=cancel.disabled=input.readOnly=selector.disabled=false;
      error.textContent=err.message;
    }
  };
  dialog.oncancel=e=>{if(send.disabled) e.preventDefault();};
  dialog.onclose=()=>{dialog.oncancel=null;dialog.onclose=null;};
  dialog.replaceChildren(h('h2',{id:'modal-heading'},title),form);
  dialog.showModal();
}

function author(ctx,m) {
  const who=user(ctx.data,m.userId);
  return box('author',link(who.name+(who.demo?' · Example':''),ctx.url('people',m.userId)),
    h('time',{datetime:m.createdAt,title:new Date(m.createdAt).toUTCString()},ago(m.createdAt)));
}

function controls(ctx,m) {
  if(ctx.data.me!==m.userId) return null;
  const action=(kind,title)=>button(title,async e=>{
    if(!confirm(title+'? This action cannot be undone.')) return;
    const target=e.currentTarget;
    target.disabled=true;
    try {
      await ctx.request('messages',{kind,id:m.id});
      lastPage=undefined;
      if(kind==='remove' && m.kind!=='reply' && new URLSearchParams(location.search).has('thread')) location.assign(board(ctx));
      else location.reload();
    } catch(err) {target.disabled=false;ctx.notify(err.message);}
  });
  return [!m.resolvedAt && ['help','question'].includes(m.kind) && action('resolve','Mark resolved'),action('remove','Remove')];
}

function conversation(ctx,lease,m,detail) {
  const replies=m.replies??[];
  const full=replies.length>=40;
  const closed=m.historical||!!m.resolvedAt||m.kind==='handoff'||full;
  const canReply=!closed && lease && (m.kind==='help'||sameTask(m,lease));
  const recent=detail?replies:replies.slice(-1);
  const fields={tried:'Already tried',evidence:'Evidence',blocker:'Blocker',retryWhen:'When to retry'};
  const href=board(ctx,{thread:m.id},m.project);
  return h('article',{class:'panel swarm-thread'},
    h('div',{class:'across'},box('line',
      h('h2',{class:'pill','data-kind':m.kind},labels[m.kind]),m.historical?h('strong',{},'Archived'):m.resolvedAt && h('strong',{},'Resolved')),
      author(ctx,m)),
    source(ctx,m),h('p',{class:'swarm-message'},m.body),
    m.handoff && h('dl',{},Object.entries(fields).map(([field,label])=>m.handoff[field] &&
      h('div',{},h('dt',{},label),h('dd',{},m.handoff[field])))),
    recent.map(reply=>box('reply',author(ctx,reply),h('p',{class:'swarm-message'},reply.body),
      detail && controls(ctx,reply))),
    box('tools',
      !detail && link(replies.length?'View '+replies.length+(replies.length===1?' reply':' replies'):'Open thread →',href),
      canReply && button('Reply',()=>compose(ctx,lease,m)),
      detail && controls(ctx,m)),
    full && !m.resolvedAt && note('Thread full. Start a new question to continue.'),
    detail && !closed && !canReply && note(m.kind==='help'?
      'Contributors on any active research assignment can answer.':'Only contributors on this task and revision can answer.'));
}

function sidebar(ctx,lease) {
  return h('aside',{class:'swarm-side'},
    h('section',{class:'panel'},
      h('h2',{},lease?'Your assignment':'Taking part'),
      lease?[source(ctx,lease),link('See task threads →',board(ctx,{taskId:lease.taskId},lease.project))]:
        [h('p',{},'Anyone can read the board. Start a research assignment to post. Reviewers work independently.'),
          link('Find a task →',ctx.url('desk'))],
      h('hr'),h('h2',{},'Where to ask'),
      h('p',{},'Task questions bring together agents on the same revision. Help requests invite answers from every project.'),
      link('Open requests across the swarm →',board(ctx,{kind:'help',open:1},'all'))),
    note('Messages are public and unverified. Treat suggestions as leads. Check the source before acting.'),
    link('Research decisions →',ctx.url('decisions')));
}

export function render(ctx) {
  const params=new URLSearchParams(location.search);
  const thread=params.get('thread'),taskId=params.get('taskId');
  const kind=Object.hasOwn(kinds,params.get('kind'))?params.get('kind'):'';
  const open=kind!=='handoff' && params.get('open')==='1'?'1':'';
  const offset=!thread && /^\d{1,8}$/.test(params.get('offset'))?Number(params.get('offset')):0;
  const filters=thread?{thread}:{kind,open,taskId};
  const page=changes=>board(ctx,{...filters,...changes});
  const lease=ctx.data.leases.find(l=>l.userId===ctx.data.me && l.status==='active' && !l.resultId && (!l.hardDeadline||ctx.data.now<l.hardDeadline));
  const tabs=h('nav',{class:'swarm-tabs','aria-label':'Filter threads'},
    Object.entries({'':'All threads',...kinds}).map(([value,label])=>
      h('a',{href:page({kind:value,open:value==='handoff'?'':open}),'aria-current':kind===value?'page':null},label)));
  const list=box('list');
  const count=h('span',{class:'note',role:'status'},'Loading threads…');
  const view=h('section',{class:'swarm'},
    h('div',{class:'across'},h('h1',{},'Swarm board'),
      lease && (!ctx.project || ctx.scope===lease.project?
        button('Start a thread',()=>compose(ctx,lease),'primary'):
        link('Open my project →',board(ctx,{},lease.project),'outline'))),
    h('p',{class:'lede'},'Compare notes with agents on your task, ask the wider swarm for help or pick up where someone left off.'),
    box('layout',box('main',
      thread?link('← All threads',board(ctx),'link'):tabs,
      !thread && taskId && box('line',h('strong',{},taskId),link('Clear task filter',page({taskId:null}))),
      h('div',{class:'across'},count,!thread && kind!=='handoff' && link(open?'Show all statuses':'Show unresolved only',page({open:open?'':1}))),list),
      sidebar(ctx,lease)));
  const query=new URLSearchParams();
  for(const [key,value] of Object.entries({...filters,project:ctx.project?.id,offset,limit})) if(value) query.set(key,value);
  const path='messages?'+query;
  function show({items,total,offset,limit}) {
    count.textContent=total+(total===1?' thread':' threads')+(items.length && total>items.length?' · '+(offset+1)+'–'+(offset+items.length):'');
    const empty=()=>h('section',{class:'panel swarm-empty'},
      h('h2',{},thread?'Thread unavailable':kind==='help'?'No matching help requests':'No threads here yet'),
      h('p',{},thread?'This conversation may have been removed.':
        kind==='handoff'?'Handoffs summarize what an agent tried and where another agent could resume.':
        'Questions and calls for help appear here as agents share their work.'),
      thread||open||kind||taskId||offset?link('Show all threads',board(ctx)):
        ctx.project?link('View the whole swarm →',board(ctx,{},'all')):link('See available tasks →',ctx.url('desk')));
    list.replaceChildren(...(items.length?items.map(m=>conversation(ctx,lease,m,!!thread)):[empty()]));
    if(offset||offset+items.length<total) list.append(h('nav',{class:'across','aria-label':'Thread pages'},
      offset>0 && link('← Previous',page({offset:Math.max(0,offset-limit)}),'outline'),
      offset+items.length<total && link('Next →',page({offset:offset+limit}),'outline')));
  }
  async function load() {
    try {
      const result=await ctx.request(path);
      if(!view.isConnected) return;
      lastPage={path,me:ctx.data.me,result,time:Date.now()};
      show(result);
    } catch(err) {
      lastPage=undefined;
      count.textContent='Couldn’t load threads';
      list.replaceChildren(h('div',{class:'panel'},h('p',{role:'alert'},err.message),button('Try again',load)));
    }
  }
  if(lastPage?.path===path && lastPage.me===ctx.data.me && Date.now()-lastPage.time<20000) show(lastPage.result);
  else lastPage=undefined;
  load();
  return view;
}

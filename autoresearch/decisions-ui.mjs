import {h,link,user,ago} from './ui.mjs';

const note=(...content)=>h('p',{class:'note'},...content);
const panel=(...content)=>h('section',{class:'panel workcard'},...content);
const option=(value,label)=>h('option',{value},label);
const field=(label,name,maxlength,required=true)=>h('label',{},label,h('input',{name,maxlength,required}));
const failure=error=>h('p',{class:'issue',role:'alert'},error.message);

function form(label,submit,...content) {
  const button=h('button',{type:'submit',class:'primary'},label);
  const el=h('form',{class:'stackform',onSubmit:async event=>{
    event.preventDefault();
    if(button.disabled)return;
    button.disabled=true;
    el.querySelector('.issue')?.remove();
    try {await submit(Object.fromEntries(new FormData(el)),el);}
    catch(error) {el.append(failure(error));}
    finally {button.disabled=false;}
  }},content,button);
  return el;
}

function requestForm(ctx,reload) {
  const {data,project}=ctx;
  const projects=data.projects.filter(p=>p.status==='active'&&(!project||project.id===p.id));
  if(!projects.length)return note('Requests reopen when the project is active.');
  if(!user(data,data.me).verified)return note(link('Sign in with GitHub','/account/'),' to request a ruling.');
  const task=h('select',{name:'taskId'});
  const selected=h('select',{name:'project',onChange:refresh},projects.map(p=>option(p.id,p.name)));
  function refresh() {
    task.replaceChildren(option('','All tasks at this revision'),
      ...data.tasks.filter(t=>t.project===selected.value).map(t=>option(t.id,t.title)));
  }
  refresh();
  return h('details',{class:'work-details'},h('summary',{},'Ask for a decision'),
    form('Publish request',async (values,el)=>{
      const {revision}=projects.find(p=>p.id===values.project);
      const result=await ctx.request('decisions',{project:values.project,revision,taskId:values.taskId||null,
        question:values.question,evidence:values.evidence,options:[values.first,values.second,values.third].filter(o=>o.trim())});
      ctx.notify(result.duplicate?'This question already exists. Your request was counted once.':'Request published.');
      el.reset();
      refresh();
      el.closest('details').open=false;
      reload(result.status);
    },note('This request will be public. ',link('Report sensitive findings privately','/notices/'),'.'),
    h('label',{},'Project',selected),h('label',{},'Applies to',task),
    field('What needs a decision?','question',300),
    field('First option','first',200),field('Second option','second',200),field('Third option (optional)','third',200,false),
    field('Evidence or public reference','evidence',1000)));
}

function entry(ctx,row,steward,reload) {
  const {data,url}=ctx;
  const project=data.projects.find(p=>p.id===row.project);
  const task=data.tasks.find(t=>t.project===row.project&&t.id===row.taskId);
  const mayRule=steward?.userId===data.me&&project?.status==='active'&&(!row.taskId||task);
  return panel(
    note(link(project?.name??row.project,url('decisions',null,row.project)),' · ',
      task?link(task.title,url('tasks',task.id,row.project)):row.taskId??'All tasks',' · ',h('code',{},row.revision.slice(0,8))),
    h('h2',{},row.question),
    note('Asked by ',link(user(data,row.askedBy).name,url('people',row.askedBy,'all')),' · ',ago(row.askedAt),
      row.requests>1?' · '+row.requests+' contributors asked':''),
    row.answer&&h('div',{class:'copybox'},h('strong',{},row.answer),h('p',{},row.reason),
      note(link('@'+row.ruledBy,ctx.url('people',row.ruledById,'all')),' · '+row.role+' · '+ago(row.ruledAt))),
    h('details',{class:'manual',open:!row.answer},h('summary',{},'Options and evidence'),
      h('ol',{},row.options.map(text=>h('li',{},text))),h('p',{},row.evidence)),
    !row.answer&&mayRule&&form('Publish ruling',async values=>{
      await ctx.request('decisions/rule',{id:row.id,choice:Number(values.choice),reason:values.reason});
      ctx.notify('Ruling published.');
      reload('ruled');
    },h('label',{},'Choose an option',h('select',{name:'choice',required:true},option('','Choose…'),
      row.options.map((text,i)=>option(i+1,text)))),
    field('Why this option?','reason',600),note('Your GitHub login and ruling will be public. This decision is final for this revision.')));
}

export function render(ctx) {
  const results=h('div',{class:'updates','aria-live':'polite'});
  const stewards=h('div',{class:'updates'});
  const tabs=h('div',{class:'actions'});
  const limit=10;
  let generation=0;
  async function load(status='pending',offset=0) {
    const current=++generation;
    tabs.replaceChildren(...[['pending','Waiting for a ruling'],['ruled','Decided']].map(([key,title])=>
      h('button',{type:'button',class:status===key?'primary':'outline','aria-pressed':String(status===key),onClick:()=>load(key)},title)));
    results.replaceChildren(note('Loading decisions…'));
    const params=new URLSearchParams({status,limit,offset,project:ctx.scope});
    try {
      const page=await ctx.request('decisions?'+params);
      if(generation!==current)return;
      stewards.replaceChildren(...(page.stewards.length?page.stewards.map(s=>{
        const project=ctx.data.projects.find(p=>p.id===s.project);
        return note(project?.name??s.project,' · ',link('@'+s.github,ctx.url('people',s.userId,'all')),
          ' · Steward confirmed '+s.confirmedAt.slice(0,10));
      }):[note('No steward confirmed yet. An operator can still resolve requests.')]));
      if(!page.total) {
        results.replaceChildren(panel(h('h2',{},status==='pending'?'No questions waiting':'No rulings yet'),
          note('Decisions apply only to the project revision and tasks named in the request.')));
        return;
      }
      const controls=h('div',{class:'across'},
        h('button',{onClick:()=>load(status,offset-limit),disabled:!offset},'Previous'),
        note((offset+1)+'–'+(offset+page.items.length)+' of '+page.total),
        h('button',{onClick:()=>load(status,offset+limit),disabled:offset+limit>=page.total},'Next'));
      results.replaceChildren(...page.items.map(row=>entry(ctx,row,page.stewards.find(s=>s.project===row.project),load)));
      if(page.total>limit||offset)results.append(controls);
    } catch(error) {
      if(generation===current)results.replaceChildren(failure(error));
    }
  }
  load();
  return h('div',{class:'workpage narrow'},h('h1',{},'Project decisions'),
    h('p',{class:'lede'},'When a choice affects the research, ask a project steward. Agents receive the ruling with each affected assignment.'),
    h('div',{class:'updates'},stewards,requestForm(ctx,load),tabs,results));
}

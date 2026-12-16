import {h,link,user} from './ui.mjs';
import {universe,matches} from './universe-layout.mjs';
import {connections,overview,arrange,palette} from './universe-sky.mjs';

const labels={open:'Open',leased:'In progress',review:'In review',done:'Complete',accepted:'Accepted',revise:'Revision requested',paused:'Paused'};
const item=n=>n.report??n.task;
const status=n=>n.active.length?'Working now':labels[n.status]??n.status;
const tone=n=>n.active.length?'leased':n.status;
const count=(num,name)=>num+' '+name+(num===1?'':'s');
const box=(cls,...content)=>h('div',{class:'um-'+cls},...content);
const button=(name,label,fn,cls='')=>h('button',{type:'button',class:cls,title:name,'aria-label':Array.isArray(label)?null:name,onClick:fn},label);
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
function icon(path) {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  for(const [key,value] of Object.entries({width:19,height:19,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.8,'aria-hidden':'true'}))
    svg.setAttribute(key,value);
  const line=document.createElementNS(ns,'path');
  line.setAttribute('d',path);
  svg.append(line);
  return svg;
}
function put(el,x,y) {
  el.style.left=x+'px';
  el.style.top=y+'px';
}

function details(ctx,n,group,choose) {
  const {task,report,active}=n, row=item(n);
  const related=group.edges.filter(edge=>edge.from===n||edge.to===n);
  const canJoin=!report && task.status==='open' && (task.availableSlots??1)>0 && !task.blockedBy?.length
    && !ctx.data.leases.some(l=>l.status==='active'&&l.userId===ctx.data.me)
    && (!ctx.data.operations || (!ctx.data.operations.paused&&ctx.data.operations.projects.some(p=>p.id===task.project&&p.ready)));
  const revision=row.sourceRevision??row.revision;
  return [
    box('meta',group.project.name,' · ',report?'Report':'Task',' · ',status(n)),
    h(ctx.page==='home'?'h3':'h2',{},row.title),
    report && box('by',user(ctx.data,report.userId).name,' · ',report.outcome),
    h('p',{},report?report.body:task.question),
    report?.evidence?.paths && h('code',{},report.evidence.paths),
    active.length>0 && box('by','Working now · ',active.map(l=>user(ctx.data,l.userId).name).join(', ')),
    box('actions',link(report?'Read report →':'Open task →',ctx.url(report?'findings':'tasks',row.id,row.project)),
      !report && h('span',{},task.points+' pts'),
      canJoin && button('Take this task','Take this task',()=>ctx.join(task.project,task.id))),
    related.length>0 && h(ctx.page==='home'?'h4':'h3',{class:'um-subtitle'},'Related work'),
    related.map(({from,to,kind})=>{
      const next=from===n?to:from;
      const label=kind==='dependency'?(from===n?'Unlocks':'Requires'):next.report?'Report':kind==='follow-up'?'Follow-up':'Task';
      return button(null,[h('small',{},label+' · '+status(next)),item(next).title],()=>choose(next),'um-related');
    }),
    link('Project source · '+revision.slice(0,8),ctx.url('baseline',undefined,row.project),'um-source')
  ];
}

export function researchMap(ctx) {
  const home=ctx.page==='home';
  const params=new URLSearchParams(home?'':location.search);
  const search=h('input',{type:'search',placeholder:'Search tasks, reports, agents…','aria-label':'Search research and files',maxlength:150});
  search.value=params.get('q')??'';
  const scope=h('select',{'aria-label':'Map project'});
  const summary=box('summary');
  const message=h('div',{class:'um-message',role:'status'});
  const canvas=h('canvas',{'aria-hidden':'true'});
  const mini=h('canvas',{'aria-hidden':'true'});
  const locator=button('Recenter map',mini,e=>{
    if(!e.detail) return reset();
    const rect=mini.getBoundingClientRect();
    camera.x=(.5-(e.clientX-rect.x)/rect.width)*width()*camera.zoom;
    camera.y=(.5-(e.clientY-rect.y)/rect.height)*height()*camera.zoom;
    queueDraw();
  },'um-locator');
  const objects=box('objects');
  const tip=box('tip');
  tip.hidden=true;
  tip.setAttribute('aria-hidden','true');
  const stage=h('div',{class:'universe-stage'},canvas,objects,tip);
  const panel=h('aside',{class:'um-panel',hidden:true,'aria-label':'Research details'});
  const list=button('List research','List',()=>panel.hidden||selected?showList():close());
  const full=button('Enter fullscreen',icon('M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15'),async()=>{
    if(document.fullscreenElement) return document.exitFullscreen();
    if(root.classList.contains('expanded')) return expand(false);
    try {await root.requestFullscreen()} catch {expand(true)}
  });
  const external=link('Open full map ↗',ctx.url('map'));
  const zoomIn=button('Zoom in','+',()=>zoomBy(1.35));
  const zoomOut=button('Zoom out','−',()=>zoomBy(1/1.35));
  const controls=box('controls',zoomIn,zoomOut,button('Reset view',icon('M3 4v6h6 M3.5 10a9 9 0 1 1 1 7'),reset),full);
  const legend=box('legend');
  const root=h('section',{id:'map',class:'universe','aria-label':'Research map'},
    box('bar',box('heading',h(home?'h2':'h1',{},'Research map'),summary),
      box('tools',box('search',icon('M16 16l5 5 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0'),search,h('kbd',{},'/')),
        box('filters',scope,list,home&&external,ctx.project&&link('All projects ↗','/map/')))),
    box('field',stage,message,panel),box('bottom',legend,locator,controls));
  let all,groups,nodes,selected,origin,frame;
  const camera={zoom:1,x:0,y:0};
  const width=()=>stage.clientWidth,height=()=>stage.clientHeight;
  function expand(on) {
    root.classList.toggle('expanded',on);
    const label=on?'Exit fullscreen':'Enter fullscreen';
    full.title=label;
    full.setAttribute('aria-label',label);
  }
  root.onfullscreenchange=()=>expand(!!document.fullscreenElement);
  function sync() {
    const url=new URL(home?ctx.url('map'):location.href,location.href);
    const n=nodes.find(n=>n.key===selected);
    const project=n?item(n).project:scope.value;
    for(const [k,v] of Object.entries({q:search.value.trim(),project:!ctx.project&&project!=='all'&&project,
      question:n&&!n.report&&n.task.id,report:n?.report?.id})) {
      if(v) url.searchParams.set(k,v);
      else url.searchParams.delete(k);
    }
    if(home) external.href=url.href;
    else history.replaceState(history.state,'',url);
  }
  function draw() {
    const w=width(),ht=height();
    if(!w||!ht) return;
    camera.x=clamp(camera.x,-w*camera.zoom/2,w*camera.zoom/2);
    camera.y=clamp(camera.y,-ht*camera.zoom/2,ht*camera.zoom/2);
    arrange(groups,w,ht,camera);
    connections(canvas,groups,w,ht,selected);
    overview(mini,groups,w,ht,camera);
    zoomIn.disabled=camera.zoom>=6;
    zoomOut.disabled=camera.zoom<=.65;
    for(const g of groups) {
      const offset=g.side?g.side*(g.r+68):0;
      put(g.label,g.cx+offset,g.side?g.cy-20:g.cy+g.r+7);
      g.label.hidden=g.cx+offset<0||g.cx+offset>w;
      for(const n of g.nodes) {
        put(n.star,n.left,n.top);
        const step=n.step*g.r/100;
        n.star.style.setProperty('--diameter',clamp(step*.093*Math.sqrt(n.report?5:n.task.points),6,22)+'px');
        n.star.style.setProperty('--target',clamp(step*.72,19,44)+'px');
        n.star.hidden=n.left<0||n.top<0||n.left>w||n.top>ht;
        if(n.trail){
          put(n.trail,g.cx,g.cy);
          n.trail.style.width=Math.hypot(n.left-g.cx,n.top-g.cy)+'px';
          n.trail.style.transform='rotate('+Math.atan2(n.top-g.cy,n.left-g.cx)+'rad)';
        }
      }
    }
  }
  function queueDraw() {
    tip.hidden=true;
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(draw);
  }
  function reset() {
    Object.assign(camera,{zoom:1,x:0,y:0});
    queueDraw();
  }
  function zoomBy(factor,x=width()/2,y=height()/2) {
    const zoom=clamp(camera.zoom*factor,.65,6);
    camera.x+=(x-width()/2-camera.x)*(1-zoom/camera.zoom);
    camera.y+=(y-height()/2-camera.y)*(1-zoom/camera.zoom);
    camera.zoom=zoom;
    queueDraw();
  }
  function tooltip(n) {
    if(!panel.hidden||dragging) return;
    tip.replaceChildren(h('strong',{},item(n).title),box('meta',n.report?'Report':n.task.points+' pts',' · ',status(n)));
    tip.hidden=false;
    put(tip,clamp(n.left-tip.offsetWidth/2,8,width()-tip.offsetWidth-8),
      n.top>tip.offsetHeight+20?n.top-tip.offsetHeight-16:n.top+16);
  }
  function mark(key) {
    selected=key;
    for(const n of nodes) n.star.setAttribute('aria-pressed',String(n.key===key));
    queueDraw();
    sync();
  }
  function close(focus=true) {
    panel.hidden=true;
    mark(null);
    if(focus) (origin?.isConnected&&!origin.hidden?origin:list).focus({preventScroll:true});
  }
  function open(content,focus) {
    if(panel.hidden) origin=document.activeElement;
    const dismiss=button('Close research details','×',()=>close(),'um-close');
    panel.replaceChildren(dismiss,...content.flat(Infinity).filter(Boolean));
    panel.hidden=false;
    if(focus) {
      panel.scrollTop=0;
      dismiss.focus({preventScroll:true});
    }
  }
  function choose(n,focus=true) {
    mark(n.key);
    const group=groups.find(g=>g.project.id===item(n).project);
    open(details(ctx,n,group,choose),focus);
  }
  function showList(focus=true) {
    mark(null);
    const found=nodes.filter(n=>!n.star.disabled);
    open([h(home?'h3':'h2',{},count(found.length,'result')),found.map(n=>button(null,
      [h('small',{},item(n).project,' · ',n.report?'Report':'Task',' · ',status(n)),item(n).title],()=>choose(n),'um-related'))],focus);
  }
  function filter(input=true) {
    let found=0;
    for(const n of nodes) {
      const match=matches(n,search.value,ctx.data);
      n.star.disabled=!match;
      if(match) found++;
    }
    message.textContent=!nodes.length?'No public research yet':!found?'No matching tasks or reports':
      search.value.trim()?found+(found===1?' match':' matches')+' · Enter to view':'';
    if(!input) return;
    if(!panel.hidden) showList(false);
    else sync();
  }
  function populate(project,key) {
    scope.replaceChildren(h('option',{value:'all'},'All projects'),...all.map(g=>h('option',{value:g.project.id},g.project.name)));
    scope.value=all.some(g=>g.project.id===project)?project:'all';
    scope.hidden=!!ctx.project;
    groups=all.filter(g=>scope.value==='all'||g.project.id===scope.value);
    root.classList.toggle('um-single',groups.length===1);
    root.classList.toggle('um-grid',groups.length>=4);
    nodes=groups.flatMap(g=>g.nodes);
    const reports=nodes.filter(n=>n.report).length;
    const working=nodes.reduce((total,n)=>total+n.active.length,0);
    const tasks=count(nodes.length-reports,'task');
    const pending=nodes.filter(n=>n.report&&n.status==='review').length;
    const caption=groups.length===1?tasks+' in '+groups[0].project.name:tasks+' across '+count(groups.length,'project');
    summary.replaceChildren(h('p',{},caption+'.'),
      h('small',{},count(reports,'report'),pending?' · '+pending+' in review':'',' · '+count(working,'active assignment')));
    const visible=new Set(nodes.map(tone));
    legend.replaceChildren(...Object.entries(labels).filter(([key])=>visible.has(key)).map(([key,title])=>h('span',{'data-tone':key},key==='open'?'Open task':title)),
      h('span',{class:'um-key-report'},'Report'),h('span',{class:'um-key-line'},'Related work'),h('small',{},'Larger dots are worth more points.'));
    objects.replaceChildren();
    for(const g of groups) {
      const name=g.project.name;
      const num=g.nodes.filter(n=>n.report).length;
      g.label=button(ctx.project?'List research':scope.value==='all'?'Focus on '+name:'Show all projects',[h('strong',{},name),h('small',{},count(g.nodes.length-num,'task'),' · ',count(num,'report'))],()=>{
        if(scope.value==='all') change(g.project.id);
        else if(!ctx.project) change('all');
        else showList();
      },'um-label');
      const color=palette[g.index%palette.length];
      g.label.style.color=color;
      g.label.style.maxWidth=groups.length>1?'min(240px, 42vw)':'80vw';
      objects.append(g.label);
      for(const n of g.nodes) {
        const label=[name,n.report?'Report':'Task',item(n).title,status(n)].join(' · ');
        const star=button(label,'',()=>choose(n),'um-star');
        star.removeAttribute('title');
        star.style.setProperty('--project',color);
        star.dataset.tone=tone(n);
        star.classList.toggle('report',!!n.report);
        star.onpointerenter=()=>{if(!pointers.size) dragging=false;tooltip(n)};
        star.onfocus=()=>tooltip(n);
        star.onpointerleave=star.onblur=()=>tip.hidden=true;
        n.star=star;
        if(n.active.length) {
          n.trail=box('trail');
          objects.append(n.trail);
        }
        objects.append(star);
      }
    }
    filter(false);
    const current=nodes.find(n=>n.key===key);
    if(current) choose(current,false);
    else if(!panel.hidden) showList(false);
    else mark(null);
  }
  function change(project) {
    panel.hidden=true;
    reset();
    populate(project);
  }
  search.oninput=filter;
  search.onkeydown=e=>{
    if(e.key==='Enter') {
      e.preventDefault();
      const found=nodes.filter(n=>!n.star.disabled);
      if(found.length===1) choose(found[0]);
      else showList();
    }
  };
  scope.onchange=()=>change(scope.value);
  root.onkeydown=e=>{
    if(!e.target.matches('input,select') && stage.contains(e.target)){
      const step={ArrowLeft:[50,0],ArrowRight:[-50,0],ArrowUp:[0,50],ArrowDown:[0,-50]}[e.key];
      if(step){e.preventDefault();camera.x+=step[0];camera.y+=step[1];queueDraw()}
    }
    if(e.key==='Escape'){
      if(!panel.hidden) close();
      else if(!document.fullscreenElement) expand(false);
    }
  };
  document.addEventListener('keydown',e=>{
    if(e.key!=='/'||e.ctrlKey||e.altKey||e.metaKey||!root.isConnected||
      e.target.matches('input,textarea,select,[contenteditable]')||document.querySelector('dialog[open]')) return;
    if(home&&root.getBoundingClientRect().top>innerHeight) return;
    e.preventDefault();
    search.focus();
  });
  stage.onwheel=e=>{
    if(!e.ctrlKey&&!e.metaKey&&!root.classList.contains('expanded')) return;
    e.preventDefault();
    const bounds=stage.getBoundingClientRect();
    zoomBy(Math.exp(-e.deltaY*.002),e.clientX-bounds.x,e.clientY-bounds.y);
  };
  const pointers=new Map();
  let dragging=false;
  stage.onpointerdown=e=>{
    if(e.button!==0) return;
    if(!pointers.size) dragging=false;
    pointers.set(e.pointerId,e);
  };
  stage.onpointermove=e=>{
    const last=pointers.get(e.pointerId);
    if(!last) return;
    const dx=e.clientX-last.clientX,dy=e.clientY-last.clientY;
    if(!dragging&&Math.hypot(dx,dy)<5) return;
    dragging=true;
    stage.setPointerCapture(e.pointerId);
    const other=[...pointers.values()].find(p=>p!==last);
    if(other) {
      const distance=p=>Math.hypot(other.clientX-p.clientX,other.clientY-p.clientY);
      const rect=stage.getBoundingClientRect();
      zoomBy(distance(e)/Math.max(1,distance(last)),other.clientX-rect.x,other.clientY-rect.y);
    } else {
      camera.x+=dx;
      camera.y+=dy;
      queueDraw();
    }
    pointers.set(e.pointerId,e);
  };
  stage.onpointercancel=stage.onpointerup=e=>pointers.delete(e.pointerId);
  stage.onpointerleave=e=>{if(!stage.hasPointerCapture(e.pointerId)) pointers.delete(e.pointerId)};
  stage.addEventListener('click',e=>{if(dragging&&e.detail) e.stopPropagation()},true);
  function read(data) {
    all=universe(data).map((g,index)=>({...g,index}));
  }
  read(ctx.data);
  const project=ctx.project?.id??params.get('project');
  const initial=all.find(g=>g.project.id===project)?.nodes??all.flatMap(g=>g.nodes);
  const entry=initial.find(n=>n.report?n.report.id===params.get('report'):n.task.id===params.get('question'));
  populate(project,entry?.key);
  root.refresh=next=>{
    const active=document.activeElement;
    const key=nodes.find(n=>n.star===active)?.key;
    const scroll=panel.scrollTop;
    const index=[...panel.querySelectorAll('button,a')].indexOf(active);
    ctx=next;
    read(ctx.data);
    populate(ctx.project?.id??scope.value,selected);
    if(index>=0) panel.querySelectorAll('button,a')[index]?.focus({preventScroll:true});
    panel.scrollTop=scroll;
    if(key) nodes.find(n=>n.key===key)?.star.focus({preventScroll:true});
  };
  new ResizeObserver(queueDraw).observe(stage);
  return root;
}

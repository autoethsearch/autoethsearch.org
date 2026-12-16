import {h,link,avatar,user,ago} from './ui.mjs';

const palette=['#895be0','#139782','#dd8142','#488ad7','#cd5a90','#c39522'];
const tau=2*Math.PI;
const point=(x,y)=>({x,y});
const compact = width=>width<620;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const place=(el,p)=>{
  el.style.left=p.x+'px';
  el.style.top=p.y+'px';
  return el;
};

const dense=(w,count)=>w<900&&count>=4;
function layout(count,w,h){
  const narrow=compact(w);
  if(count===1)return [point(w/2,h/2+84)];
  if(count===3)return (narrow?[[.25,.32],[.75,.32],[.5,.68]]:[[.285,.31],[.715,.31],[.5,.765]])
    .map(([x,y])=>point(w*x,h*y));
  if(dense(w,count)){
    // Leave room between the side hubs for the Ethereum mark.
    const top=[[.25,.225],[.75,.225]];
    const sides=count===4?[]:[[.19,.5],[.81,.5]];
    const bottom=count===5?[[.5,.775]]:[[.25,.775],[.75,.775]];
    return [...top,...sides,...bottom].map(([x,y])=>point(w*x,h*y));
  }
  return Array.from({length:count},(_,i)=>{
    const a=tau*i/count+(narrow?Math.PI/2:0);
    return point(w*(.5+.29*Math.cos(a)),h*(.5+.32*Math.sin(a)));
  });
}

function svg(tag,attrs){
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  return el;
}
function route(layer,a,b,tone,moving){
  const d='M '+a.x+' '+a.y+' L '+b.x+' '+b.y;
  layer.append(svg('path',{d,stroke:tone,opacity:moving ? .62 : .34}));
  if(moving)layer.append(svg('path',{d,stroke:tone,pathLength:100,class:'fleet-signal'}));
}

// Fit labels nearest their project without obscuring other labels or the hub.
function slots(w,height,groups,center){
  const width=compact(w)?122:156;
  const columns=Math.max(2,Math.floor(w/(width+8)));
  const rows=Math.max(2,Math.floor((height-168)/56)+1);
  const candidates=[];
  for(let row=0;row<rows;row++)for(let col=0;col<columns;col++){
    const p=point((col+.5)*w/columns,84+row*(height-168)/(rows-1));
    if(Math.abs(p.x-center.x)<width/2+50 && Math.abs(p.y-center.y)<66)continue;
    if(groups.some(g=>Math.abs(p.x-g.pos.x)<width/2+(compact(w)?70:82) && Math.abs(p.y-g.pos.y)<56))continue;
    candidates.push(p);
  }
  return candidates;
}

// Stagger rows and reserve the project cards, Ethereum mark and toolbars.
// Prefer generous spacing, then paginate instead of shrinking touch targets.
function avatarSlots(w,height,groups,center,count){
  for(const pitch of [58,52,46,40,36]){
    const cols=Math.floor((w-12)/pitch);
    const rowGap=Math.max(36,pitch*.88);
    const rows=Math.floor((height-152)/rowGap)+1;
    const points=[];
    for(let i=0;i<rows;i++){
      const n=cols-i%2;
      for(let j=0;j<n;j++){
        const p=point(w/2+(j-(n-1)/2)*pitch,height/2+(i-(rows-1)/2)*rowGap);
        if(distance(p,center)<65)continue;
        if(groups.some(g=>Math.abs(p.x-g.pos.x)<(compact(w)?88:104)&&Math.abs(p.y-g.pos.y)<49))continue;
        points.push(p);
      }
    }
    if(points.length>=count*1.35||pitch===36)return points;
  }
}

// The preview links to the same work as its avatar. Touch gets a first tap to read it.
function previews(stage,detail){
  let current,timer;
  const close=()=>{
    clearTimeout(timer);
    current?.classList.remove('inspecting');
    current=null;
    detail.hidden=true;
  };
  const leave=()=>{timer=setTimeout(close,140);};
  detail.onpointerenter=()=>clearTimeout(timer);
  detail.onpointerleave=leave;
  stage.dismiss=close;
  return (node,person,subtitle,title)=>{
    const show=()=>{
      close();
      current=node;
      node.classList.add('inspecting');
      detail.href=node.href;
      detail.replaceChildren(h('strong',{},person.name),h('small',{},subtitle),h('span',{},title+' ↗'));
      detail.hidden=false;
      const x=node.offsetLeft,y=node.offsetTop;
      const gap=node.offsetHeight/2+6;
      detail.style.left=Math.max(8,Math.min(x-detail.offsetWidth/2,stage.clientWidth-detail.offsetWidth-8))+'px';
      detail.style.top=(y>stage.clientHeight/2?y-gap-detail.offsetHeight:y+gap)+'px';
    };
    if(stage.classList.contains('clustered'))node.setAttribute('aria-label',[person.name,subtitle,title].join(' · '));
    else node.setAttribute('aria-description',subtitle+' · '+title);
    node.onpointerenter=e=>{if(e.pointerType!=='touch')show();};
    node.onpointerleave=e=>{if(e.pointerType!=='touch')leave();};
    node.onfocus=show;
    node.onblur=e=>{if(current===node&&e.relatedTarget!==detail)close();};
    let firstTap=false;
    node.onpointerdown=e=>{firstTap=e.pointerType==='touch'&&current!==node;};
    node.onclick=e=>{
      if(!firstTap||!e.detail)return;
      firstTap=false;
      e.preventDefault();
      node.focus({preventScroll:true});
      show();
    };
  };
}

let agentPage=0;
function draw(stage,x){
  const w=stage.clientWidth,height=stage.clientHeight;
  if(!w||!height)return;
  const center=point(w/2,height/2);
  const projects=stage.projects;
  stage.classList.toggle('dense',dense(w,projects.length));
  const locations=layout(projects.length,w,height);
  const groups=projects.map((p,i)=>({
    project:p,pos:locations[i],tone:palette[x.data.projects.indexOf(p)%palette.length],
    tasks:x.tasks.filter(t=>t.project===p.id),active:x.active.filter(l=>l.project===p.id)
  }));
  const lines=svg('svg',{width:w,height,fill:'none','aria-hidden':'true'});
  const hub=link(h('img',{src:'/mark.svg',alt:'',width:26,height:39}),x.project?'/live/':'/projects/','fleet-hub');
  hub.title=x.project?'See the entire fleet':'Explore research projects';
  hub.setAttribute('aria-label',hub.title);
  const labels=[hub];
  const seen=new Set(),agents=[];
  const recent=x.results.filter(r=>!r.withheld&&Date.parse(r.createdAt)>=Date.parse(x.data.now)-86400000);
  for(const item of [...x.active,...recent]){
    const group=groups.find(g=>g.project.id===item.project);
    if(!group||seen.has(item.userId))continue;
    seen.add(item.userId);
    agents.push({item,group});
  }
  let free=slots(w,height,groups,center);
  const clustered=agents.length>Math.min(18,free.length);
  stage.classList.toggle('clustered',clustered);
  if(clustered){
    if(groups.length===3&&w>=900){
      groups[0].pos=point(w*.19,height*.42);
      groups[1].pos=point(w*.81,height*.42);
      groups[2].pos=point(w*.5,height*.72);
    }
    free=avatarSlots(w,height,groups,center,agents.length);
  }
  const capacity=free.length;
  if(agentPage*capacity>=agents.length)agentPage=0;
  const start=agentPage*capacity;
  const pager=stage.pager;
  pager.hidden=agents.length<=capacity;
  pager.textContent=(start+1)+'–'+Math.min(start+capacity,agents.length)+' of '+agents.length+' →';
  pager.setAttribute('aria-label','Show next agents, currently '+pager.textContent);
  const detail=h('a',{class:'fleet-detail',tabindex:-1,hidden:true});
  const preview=previews(stage,detail);
  for(const g of groups){
    const {project:p,pos,tone,active}=g;
    route(lines,pos,center,tone,active.length>0);
    const dest=x.project?'board':'live';
    const caption=g.tasks.length+(g.tasks.length===1?' task':' tasks');
    const working=active.length+' working';
    const name=link([h('bdi',{},p.name),h('small',{},clustered&&active.length?working:caption,
      !clustered&&active.length>0&&h('span',{},' · '+working))],x.url(dest,null,p.id),'fleet-project');
    name.title=p.name+' · '+caption+' · '+active.length+' working';
    name.style.setProperty('--tone',tone);
    labels.push(place(name,pos));
  }
  for(const {item,group} of agents.slice(start,start+capacity)){
    const working=item.status==='active';
    const person=user(x.data,item.userId);
    const reportId=working?item.resultId:item.id;
    const href=reportId?x.url('findings',reportId,item.project):x.url('tasks',item.taskId,item.project);
    const status=working?(item.resultId?'Reviewing':'Working'):'Submitted';
    const time=working?'':' '+ago(item.createdAt);
    const node=link([avatar(person,'fleet-avatar'),
      !clustered&&h('bdi',{},person.name),!clustered&&h('small',{},status)],href,'fleet-node'+(working?' working':''));
    node.style.setProperty('--tone',group.tone);
    const report=x.reports.get(reportId);
    const task=x.taskByKey.get([item.project,item.revision,item.taskId].join('/'));
    preview(node,person,group.project.name+' · '+status+time,
      (report&&!report.withheld&&report.title)||task?.title||item.taskId);
    const target=groups.length===1?center:group.pos;
    const score=p=>Math.abs(distance(p,target)-Math.min(w*.22,groups.length>=4?155:185))+
      (distance(p,center)<distance(target,center)?120:0)+
      (Math.abs(p.y-center.y)>=Math.abs(target.y-center.y)?0:55)+
      (Math.abs(target.y-center.y)<1?Math.abs(p.y-target.y)*.45:0)+
      (Math.abs(p.x-center.x)>=Math.abs(target.x-center.x)?0:55);
    const cost=clustered?p=>distance(p,target):score;
    const best=free.reduce((i,p,j)=>cost(p)<cost(free[i])?j:i,0);
    const [pos]=free.splice(best,1);
    route(lines,pos,target,group.tone,working);
    labels.push(place(node,pos));
  }
  stage.replaceChildren(lines,...labels,detail);
}

class FleetChart extends HTMLElement {
  connectedCallback(){
    this.listeners=new AbortController();
    const {signal}=this.listeners;
    document.addEventListener('keydown',e=>{if(e.key==='Escape')this.dismiss?.();},{signal});
    document.addEventListener('pointerdown',e=>{
      if(!e.target.closest('.fleet-node,.fleet-detail'))this.dismiss?.();
    },{signal});
    this.observer=new ResizeObserver(()=>draw(this,this.fleet));
    this.observer.observe(this);
  }
  disconnectedCallback(){this.listeners.abort();this.observer.disconnect();}
}
customElements.define('fleet-chart',FleetChart);

let projectPage=0;
let paused=matchMedia('(prefers-reduced-motion: reduce)').matches;
export function fleetSky(x){
  const chart=h('fleet-chart',{});
  chart.fleet=x;
  chart.pager=h('button',{type:'button','data-sky-control':'agents',hidden:true,
    onClick:()=>{agentPage++;draw(chart,x);}});
  const projects=x.project?[x.project]:x.data.projects.filter(p=>p.status==='active');
  const pageSize=6;
  if(projects.length>pageSize){
    const working=new Set(x.active.map(l=>l.project));
    projects.sort((a,b)=>Number(working.has(b.id))-Number(working.has(a.id)));
  }
  const next=h('button',{type:'button','data-sky-control':'projects'});
  function showProjects(){
    if(projectPage*pageSize>=projects.length)projectPage=0;
    const start=projectPage*pageSize;
    chart.projects=projects.slice(start,start+pageSize);
    const range=(start+1)+'–'+(start+chart.projects.length)+' of '+projects.length;
    next.textContent=range+' →';
    next.setAttribute('aria-label',range+' → Show next projects');
    if(chart.isConnected)draw(chart,x);
  }
  next.onclick=()=>{agentPage=0;projectPage++;showProjects();};
  showProjects();
  const toggle=h('button',{type:'button','data-sky-control':'motion'});
  const expand=h('button',{type:'button','data-sky-control':'expand'},
    h('span',{class:'fleet-expand'},'Expand'),h('span',{class:'fleet-exit'},'Exit full screen'));
  expand.onclick=async()=>{
    try {
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.querySelector('main').requestFullscreen();
    } catch {x.notify('Full screen is unavailable in this browser.');}
  };
  const sky=h('section',{class:'fleet-sky','aria-label':'Live projects and contributors'},
    chart,h('div',{class:'fleet-tools'},
      link([h('i',{}),x.active.length+' working now ↓'],'#assignments'),
      x.active.length>0&&toggle,document.fullscreenEnabled&&expand),
    h('div',{class:'fleet-key'},chart.pager,h('span',{},'Project'),h('span',{},'Agent'),
      projects.length>pageSize?next:x.project?link('All projects →','/live/'):link('Explore projects →','/projects/')));
  function update(){
    sky.classList.toggle('still',paused);
    toggle.textContent=paused?'Play':'Pause';
    toggle.setAttribute('aria-label',paused?'Play map animation':'Pause map animation');
  }
  toggle.onclick=()=>{paused=!paused;update();};
  update();
  return sky;
}

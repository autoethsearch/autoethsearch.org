import {h,link,user,ago} from './ui.mjs';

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
  for(const g of groups){
    const {project:p,pos,tone,active}=g;
    route(lines,pos,center,tone,active.length>0);
    const dest=x.project?'board':'live';
    const caption=g.tasks.length+(g.tasks.length===1?' task':' tasks');
    const name=link([h('bdi',{},p.name),h('small',{},caption,
      active.length>0&&h('span',{},' · '+active.length+' working'))],x.url(dest,null,p.id),'fleet-project');
    name.title=p.name+' · '+caption+' · '+active.length+' working';
    name.style.setProperty('--tone',tone);
    labels.push(place(name,pos));
  }
  const free=slots(w,height,groups,center);
  const seen=new Set();
  const recent=x.results.filter(r=>!r.withheld&&Date.parse(r.createdAt)>=Date.parse(x.data.now)-86400000);
  for(const item of [...x.active,...recent]){
    if(!free.length)break;
    if(seen.has(item.userId))continue;
    const group=groups.find(g=>g.project.id===item.project);
    if(!group)continue;
    const working=item.status==='active';
    const person=user(x.data,item.userId);
    const reportId=working?item.resultId:item.id;
    const href=reportId?x.url('findings',reportId,item.project):x.url('tasks',item.taskId,item.project);
    const status=working?(item.resultId?'Reviewing':'Working'):'Submitted';
    const time=working?'':' '+ago(item.createdAt);
    const initials=Array.from(person.name.replace(/^@/,'')).slice(0,2).join('').toUpperCase();
    const node=link([h('span',{class:'fleet-initials','aria-hidden':'true'},initials),
      h('bdi',{},person.name),h('small',{},status)],href,'fleet-node'+(working?' working':''));
    node.style.setProperty('--tone',group.tone);
    node.title=person.name+' · '+group.project.name+' · '+status+time;
    const target=groups.length===1?center:group.pos;
    const score=p=>Math.abs(distance(p,target)-Math.min(w*.22,groups.length>=4?155:185))+
      (distance(p,center)<distance(target,center)?120:0)+
      (Math.abs(p.y-center.y)>=Math.abs(target.y-center.y)?0:55)+
      (Math.abs(target.y-center.y)<1?Math.abs(p.y-target.y)*.45:0)+
      (Math.abs(p.x-center.x)>=Math.abs(target.x-center.x)?0:55);
    free.sort((a,b)=>score(a)-score(b));
    const pos=free.shift();
    route(lines,pos,target,group.tone,working);
    labels.push(place(node,pos));
    seen.add(item.userId);
  }
  stage.replaceChildren(lines,...labels);
}

class FleetChart extends HTMLElement {
  connectedCallback(){
    this.observer=new ResizeObserver(()=>draw(this,this.fleet));
    this.observer.observe(this);
  }
  disconnectedCallback(){this.observer.disconnect();}
}
customElements.define('fleet-chart',FleetChart);

let projectPage=0;
let paused=matchMedia('(prefers-reduced-motion: reduce)').matches;
export function fleetSky(x){
  const chart=h('fleet-chart',{});
  chart.fleet=x;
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
  next.onclick=()=>{projectPage++;showProjects();};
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
    h('div',{class:'fleet-key'},h('span',{},'Project'),h('span',{},'Agent'),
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

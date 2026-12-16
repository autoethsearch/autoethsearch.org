import {h,link,user,ago} from './ui.mjs';

const palette=['#b699ff','#59e5cf','#ffb278','#81bfff','#ff95cb','#ffe084'];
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
  if(count===1)return [point(w/2,h/2)];
  if(count===3)return (narrow?[[.24,.275],[.76,.295],[.5,.715]]:[[.235,.32],[.75,.295],[.39,.79]])
    .map(([x,y])=>point(w*x,h*y));
  if(dense(w,count)){
    // Leave room between the side hubs for the Ethereum mark.
    const top=[[.25,.23],[.75,.23]];
    const sides=count===4?[]:[[.2,.51],[.8,.51]];
    const bottom=count===5?[[.5,.71]]:[[.25,.71],[.75,.71]];
    return [...top,...sides,...bottom].map(([x,y])=>point(w*x,h*y));
  }
  return Array.from({length:count},(_,i)=>{
    const a=tau*i/count+(narrow?Math.PI/2:0);
    return point(w*(.5+.29*Math.cos(a)),h*(.5+.32*Math.sin(a)));
  });
}

// Keep the sky fixed between snapshots. Only the coloured stars represent tasks.
function backdrop(canvas,w,height,groups){
  const scale=Math.min(2,window.devicePixelRatio||1);
  canvas.width=w*scale;
  canvas.height=height*scale;
  const c=canvas.getContext('2d');
  c.scale(scale,scale);
  let seed=443;
  const rnd=()=>((seed=seed*16807%2147483647)/2147483647);
  function dot(x,y,r,color){
    c.fillStyle=color;
    c.beginPath();
    c.arc(x,y,r,0,tau);
    c.fill();
  }
  function halo(x,y,r,color){
    const glow=c.createRadialGradient(x,y,0,x,y,r);
    glow.addColorStop(0,color);
    glow.addColorStop(1,color.slice(0,7)+'00');
    dot(x,y,r,glow);
  }
  function orbit(x,y,rx,ry,angle,color,dashed=false){
    c.beginPath();
    c.ellipse(x,y,rx,ry,angle,0,tau);
    c.strokeStyle=color;
    c.setLineDash(dashed?[2,6]:[]);
    c.stroke();
  }
  const center=point(w/2,height/2);
  for(let i=0;i<5;i++){
    orbit(center.x,center.y,w*(.19+i*.108),height*(.18+i*.105),-.2,'#b7b2ff23',i%2);
  }
  for(let i=0;i<w*height/400;i++){
    const x=rnd()*w,y=rnd()*height,r=.28+rnd()**6*.96;
    if(r>1.17)halo(x,y,9,'#a8baff55');
    c.globalAlpha=.18+.67*rnd();
    dot(x,y,r,'#e1e4ff');
    if(r>1.225){
      c.fillRect(x-4,y-.35,8,.7);
      c.fillRect(x-.35,y-4,.7,8);
    }
  }
  c.globalAlpha=1;
  for(const {pos:{x,y},tone,tasks,index} of groups){
    const solo=groups.length===1;
    const radius=solo ? Math.min(w*.41,height*.44) : Math.min(w*.15,height*(groups.length>=4 ? .17 : .21));
    const tilt=index%2 ? .28 : -.3;
    halo(x,y,radius*1.65,tone+'29');
    orbit(x,y,radius,radius*.7,tilt,tone+'45',true);
    orbit(x,y,radius*.79,radius*.5,tilt,tone+'28');
    // Spread the task markers along an inclined ellipse, with small variations.
    const stars=tasks.slice(0,120).map((task,i)=>{
      // Leave space for the label below each hub on compact maps.
      const crowded=solo?radius<180:radius<115;
      const a=i*(crowded?4.1:tau)/Math.min(120,tasks.length)+(crowded?2.7-tilt:.7);
      const r=radius*(.68+rnd()*.52);
      const u=r*Math.cos(a),v=r*.75*Math.sin(a);
      return {x:x+u*Math.cos(tilt)-v*Math.sin(tilt),y:y+u*Math.sin(tilt)+v*Math.cos(tilt),task};
    });
    c.setLineDash([]);
    c.strokeStyle=tone+'46';
    c.beginPath();
    stars.forEach(({x:sx,y:sy},i)=>{
      if(i%5===0)c.moveTo(sx,sy);
      else c.lineTo(sx,sy);
    });
    c.stroke();
    for(const star of stars){
      const size=star.task.activeCount ? 4 : (radius<80 ? 1.1 : 1.55)+rnd()*1.25;
      halo(star.x,star.y,size*5,tone+'7a');
      dot(star.x,star.y,size,tone);
      dot(star.x,star.y,size*.57,'#ffffff');
    }
    halo(x,y,36,tone+'c8');
    dot(x,y,6,'#ffffff');
  }
}

function svg(tag,attrs){
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  return el;
}
function route(layer,a,b,tone,moving){
  const d='M '+a.x+' '+a.y+' Q '+((a.x+b.x)*.5+(b.y-a.y)*.12)+' '+((a.y+b.y)*.5-(b.x-a.x)*.12)+' '+b.x+' '+b.y;
  layer.append(svg('path',{d,stroke:tone,opacity:moving ? .88 : .48}));
  if(moving)layer.append(svg('path',{d,stroke:tone,pathLength:100,class:'fleet-signal'}));
}

// Fit labels nearest their project without obscuring other labels or the hub.
function slots(w,height,groups,center){
  const width=compact(w)?120:160;
  const columns=Math.max(2,Math.floor(w/(width+8)));
  const rows=Math.max(2,Math.floor((height-110)/60));
  const candidates=[];
  for(let row=0;row<rows;row++)for(let col=0;col<columns;col++){
    const p=point((col+.5)*w/columns,84+row*(height-168)/(rows-1));
    if(Math.abs(p.x-center.x)<width/2+40 && Math.abs(p.y-center.y)<(groups.length===1?116:68))continue;
    if(groups.some(g=>Math.abs(p.x-g.pos.x)<width/2+56 && Math.abs(p.y-g.pos.y-16)<56))continue;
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
    project:p,pos:locations[i],index:i,tone:palette[x.data.projects.indexOf(p)%palette.length],
    tasks:x.tasks.filter(t=>t.project===p.id),active:x.active.filter(l=>l.project===p.id)
  }));
  const canvas=h('canvas',{'aria-hidden':'true'});
  backdrop(canvas,w,height,groups);
  const lines=svg('svg',{width:w,height,fill:'none','aria-hidden':'true'});
  const hub=link(h('img',{src:'/mark.svg',alt:'',width:36,height:54}),x.project?'/live/':'/projects/','fleet-hub');
  hub.title=x.project?'See the entire fleet':'Explore research projects';
  hub.setAttribute('aria-label',hub.title);
  const labels=[hub];
  for(const g of groups){
    const {project:p,pos,tone,active}=g;
    const solo=groups.length===1;
    if(!solo)route(lines,pos,center,tone,active.length>0);
    const dest=x.project?'board':'live';
    const caption=active.length?active.length+' working':g.tasks.length+' tasks';
    const name=link([h('bdi',{},p.name),h('small',{},caption)],x.url(dest,null,p.id),'fleet-project'+(solo?' solo':''));
    name.title=p.name+' · '+g.tasks.length+' tasks';
    name.style.setProperty('--tone',tone);
    labels.push(place(name,point(pos.x,pos.y+(solo?76:36))));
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
    const node=link([h('bdi',{},person.name),h('small',{},status)],href,'fleet-node'+(working?' working':''));
    node.title=person.name+' · '+group.project.name+' · '+status+time;
    const score=p=>Math.abs(distance(p,group.pos)-Math.min(w*.27,230))+
      (distance(p,center)<distance(group.pos,center)?80:0);
    free.sort((a,b)=>score(a)-score(b));
    const pos=free.shift();
    route(lines,pos,group.pos,group.tone,working);
    labels.push(place(node,pos));
    seen.add(item.userId);
  }
  stage.replaceChildren(canvas,lines,...labels);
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
  const sky=h('section',{class:'fleet-sky','aria-label':'Fleet constellation'},
    chart,h('div',{class:'fleet-tools'},
      link([h('i',{}),x.active.length+' working now ↓'],'#assignments'),
      toggle,document.fullscreenEnabled&&expand),
    h('div',{class:'fleet-key'},h('span',{},'Project'),h('span',{},'Task'),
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

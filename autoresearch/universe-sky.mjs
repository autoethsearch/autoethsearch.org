export const palette=['#f5937c','#7ed5b1','#94bfff','#c8abf5','#efcc72','#eaa0ce'];

function surface(canvas,w,h){
  const ratio=Math.min(2,window.devicePixelRatio||1);
  if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){
    canvas.width=Math.round(w*ratio);
    canvas.height=Math.round(h*ratio);
  }
  const c=canvas.getContext('2d');
  if(c) {
    c.setTransform(ratio,0,0,ratio,0,0);
    c.clearRect(0,0,w,h);
  }
  return c;
}

export function connections(canvas,groups,width,height,selected) {
  const c=surface(canvas,width,height);
  if(!c) return;
  for(const {cx,cy,r,index,edges} of groups) {
    const color=palette[index%palette.length];
    c.beginPath();
    c.arc(cx,cy,r,0,Math.PI*2);
    c.fillStyle=color+'0a';
    c.fill();
    c.strokeStyle=color+'68';
    c.setLineDash([3,5]);
    c.lineWidth=1;
    c.stroke();
    c.setLineDash([]);
    for(const {from,to,kind} of edges) {
      const focus=selected===from.key||selected===to.key;
      c.strokeStyle=focus?'#ffffff':kind==='report'?'#ffcd79':'#a2adbc';
      c.lineWidth=focus?2.5:1.5;
      c.beginPath();
      c.moveTo(from.left,from.top);
      c.lineTo(to.left,to.top);
      c.stroke();
    }
  }
}

// The overview uses the original project centers, independent of pan and zoom.
export function overview(canvas,groups,width,height,{zoom,x,y}){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h) return;
  const c=surface(canvas,w,h);
  if(!c) return;
  for(const group of groups){
    c.fillStyle=palette[group.index%palette.length];
    c.beginPath();
    c.arc(group.u*w,group.v*h,Math.max(2,group.r/zoom*Math.min(w/width,h/height)),0,Math.PI*2);
    c.fill();
  }
  const left=w*(.5-(.5+x/width)/zoom),top=h*(.5-(.5+y/height)/zoom);
  c.fillStyle='#06080c99';
  c.beginPath();
  c.rect(0,0,w,h);
  c.rect(left,top,w/zoom,h/zoom);
  c.fill('evenodd');
  c.strokeStyle='#eeeae5';
  c.strokeRect(left,top,w/zoom,h/zoom);
}

export function arrange(groups,width,height,{zoom,x,y}) {
  if(!groups.length) return;
  const n=groups.length;
  const narrow=n===3&&width<600;
  const cols=narrow?1:n===3&&width>=780?3:n===6?(width>=780?3:2):
    Math.min(n,Math.max(1,Math.round(Math.sqrt(n*width/height))));
  const rows=Math.ceil(n/cols);
  const w=width/cols,h=height/rows;
  const wide=rows===1&&n===3;
  const maxRadius=narrow?Math.min((w-138)/2,h*.45):Math.min(w*.415,(h-60)*(wide?.38:.47));
  const largest=Math.max(1,...groups.map(g=>g.nodes.length));
  for(const [i,g] of groups.entries()){
    const row=Math.floor(i/cols),count=Math.min(cols,n-row*cols);
    g.side=narrow?(i%2?-1:1):0;
    const dx=(i%cols-(count-1)/2)*w;
    const cx=narrow?width/2-g.side*65:width/2+dx*(wide?.88:1);
    const cy=(row+.5)*h-(narrow?0:26)+(wide?[-.035,.095,-.09][i]*height:0);
    g.u=cx/width;
    g.v=cy/height;
    g.cx=width/2+x+(cx-width/2)*zoom;
    g.cy=height/2+y+(cy-height/2)*zoom;
    g.r=Math.max(1,maxRadius)*Math.max(.4,Math.sqrt(g.nodes.length/largest))*zoom;
    for(const node of g.nodes) {
      node.left=g.cx+node.x*g.r/100;
      node.top=g.cy+node.y*g.r/100;
    }
  }
}

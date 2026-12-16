// The haze is decorative. Only the DOM stars correspond to research records.
export const palette=['#b199ff','#5de4dc','#ffab79','#ff87be','#89bfff','#ebe282'];
function generator(seed) {
  return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
}
function glow(c,r,color,alpha) {
  const gradient=c.createRadialGradient(0,0,0,0,0,r);
  gradient.addColorStop(0,color);
  gradient.addColorStop(1,color+'00');
  c.globalAlpha=alpha;
  c.fillStyle=gradient;
  c.fillRect(-r,-r,r*2,r*2);
}
// Cache the dust separately so moving the camera never re-samples the spiral.
function galaxy(i) {
  const random=generator(i+17);
  const texture=document.createElement('canvas');
  texture.width=texture.height=960;
  const c=texture.getContext('2d'),color=palette[i%palette.length];
  c.translate(480,480);
  c.rotate(i%2?.34:-.34);
  c.scale(1,.78);
  c.globalCompositeOperation='lighter';
  glow(c,466,color,.14);
  glow(c,230,color,.14);
  for(let k=0;k<20000;k++){
    const r=Math.sqrt(random())*333;
    const spread=(random()+random()+random()-1.5);
    const a=i*1.7+(k%3)*Math.PI*2/3+r/320*5.3+spread*.27;
    const width=6+random()**3*105;
    const x=r*Math.cos(a)+(random()-.5)*width;
    const y=r*Math.sin(a)+(random()-.5)*width;
    const size=.6+random()**5*3.3;
    c.globalAlpha=(1-r/350)*(.08+random()*.42);
    c.fillStyle=k%7?color:'#e4eeff';
    c.fillRect(x,y,size,size);
  }
  glow(c,95,color,.28);
  glow(c,48,color,.55);
  glow(c,22,'#fff5ea',.76);
  return texture;
}
export function sky(canvas) {
  const textures=new Map();
  return (groups,width,height,selected)=>{
    const ratio=Math.min(2,window.devicePixelRatio||1);
    if(canvas.width!==Math.round(width*ratio)||canvas.height!==Math.round(height*ratio)){
      canvas.width=Math.round(width*ratio);
      canvas.height=Math.round(height*ratio);
    }
    const c=canvas.getContext('2d');
    if(!c) return;
    c.setTransform(ratio,0,0,ratio,0,0);
    c.clearRect(0,0,width,height);
    const random=generator(810);
    c.fillStyle='#d5daff';
    for(let i=0;i<width*height/400;i++){
      const size=.3+random()**6*1.35;
      c.globalAlpha=.12+random()*.55;
      c.fillRect(random()*width,random()*height,size,size);
    }
    for(const {cx,cy,r,index,edges} of groups) {
      if(cx+r*1.5<0||cx-r*1.5>width||cy+r*1.5<0||cy-r*1.5>height) continue;
      if(!textures.has(index)) textures.set(index,galaxy(index));
      c.globalAlpha=1;
      c.drawImage(textures.get(index),cx-r*1.5,cy-r*1.5,r*3,r*3);
      c.strokeStyle=palette[index%palette.length];
      c.globalAlpha=.28;
      c.setLineDash([2,5]);
      c.beginPath();
      c.ellipse(cx,cy,r,r*.78,index%2?.34:-.34,0,Math.PI*2);
      c.stroke();
      c.setLineDash([]);
      for(const {from,to,kind} of edges) {
        const focus=selected===from.key||selected===to.key;
        c.strokeStyle=kind==='report'?'#ffcd79':'#d9e3ff';
        c.globalAlpha=focus?.98:.56;
        c.lineWidth=focus?2:1;
        c.beginPath();
        c.moveTo(from.left,from.top);
        c.lineTo(to.left,to.top);
        c.stroke();
      }
      c.lineWidth=1;
    }
  };
}

// Reserve space below each project for its name even when the map is narrow.
export function arrange(groups,width,height,{zoom,x,y}) {
  if(!groups.length) return;
  const narrow=width<600&&groups.length===3&&width>=320;
  const cols=narrow?1:groups.length===3&&width>=800?3:
    groups.length===6?(width>=780?3:2):
    Math.min(groups.length,Math.max(1,Math.round(Math.sqrt(groups.length*width/height))));
  const rows=Math.ceil(groups.length/cols);
  const w=width/cols,h=height/rows;
  const wide=rows===1&&groups.length===3&&width>=860;
  const r=narrow?Math.min((w-145)/2,h*.56):Math.max(1,Math.min(w*.48,(h-54)*(wide?.435:.55)));
  for(const [i,g] of groups.entries()){
    const row=Math.floor(i/cols),count=Math.min(cols,groups.length-row*cols);
    g.side=narrow?(i%2?-1:1):0;
    const cx=narrow?width/2-g.side*69:width/2+(i%cols-(count-1)/2)*w;
    const cy=(row+.5)*h-(narrow?0:23)+(wide?[0,.093,-.055][i]*height:0);
    g.cx=width/2+x+(cx-width/2)*zoom;
    g.cy=height/2+y+(cy-height/2)*zoom;
    g.r=r*zoom;
    for(const n of g.nodes) {
      n.left=g.cx+n.x*g.r/100;
      n.top=g.cy+n.y*g.r/100;
    }
  }
}

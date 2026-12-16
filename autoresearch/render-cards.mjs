import {chromium} from "@playwright/test";
import {mkdirSync,readFileSync} from "node:fs"
// Generate public previews in a separate directory on a trusted build machine.
const destination=process.argv[2];
if(!destination) throw Error('Pass the output directory');
mkdirSync(destination,{recursive:true});
const b=await chromium.launch();
const p=await b.newPage({viewport:{width:1200,height:630}});
const asset=(file,mime)=>'data:'+mime+';base64,'+readFileSync(file).toString('base64');
for(const [id,title,sub,art] of [['all','Ethereum','Autoresearch','orbit.svg'],['lean-vm','leanVM','Proofs & execution','orbit.svg'],['lean-xmss','leanXMSS','Stateful signatures','tree.svg'],['lean-sphincs','leanSPHINCS','Stateless signatures','sphinx.webp']]){
await p.setContent(`<style>@font-face{font-family:DM;src:url(${asset('site/src/assets/dm-sans.woff2','font/woff2')})}@font-face{font-family:Serif;src:url(${asset('site/src/assets/instrument-serif-italic.woff2','font/woff2')})}body{margin:0;color:#1d1936;background:linear-gradient(90deg,#8462df0c 1px,transparent 1px) 0 0/54px 54px,linear-gradient(180deg,#8462df0c 1px,transparent 1px) 0 0/54px 54px,radial-gradient(ellipse at 75% 100%,#ffdaed,transparent 57%),linear-gradient(115deg,#faf9ff,#e5e0ff 70%,#d4e4ff);font:700 33px DM;padding:58px 65px;letter-spacing:-.04em}header{display:flex;align-items:center;gap:12px}h1{font-size:${title.length>10?94:119}px;letter-spacing:-.075em;margin:102px 0 0;line-height:1}em{font:400 89px Serif;color:#6842cf;letter-spacing:-.04em}footer{margin-top:89px;font:550 26px DM;letter-spacing:0;color:#504769}aside{width:505px;position:absolute;right:6px;top:80px;height:470px;display:grid;align-items:center}aside img{width:100%;max-height:455px}</style>
<header><img width="35" src="${asset('autoresearch/mark.svg','image/svg+xml')}">Autoethsearch</header><h1>${title}</h1><em>${sub}</em><footer>autoethsearch.org${id==='all'?'':'/'+id}</footer><aside><img src="${asset((art==='orbit.svg'?'autoresearch/':'site/src/assets/')+art,art.endsWith('webp')?'image/webp':'image/svg+xml')}"></aside>`);
await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:destination+'/'+id+'.jpg',quality:90});
}
await b.close()

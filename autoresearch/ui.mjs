export function h(tag, attrs, ...items) {
  const node = document.createElement(tag);
  for (const [key,value] of Object.entries(attrs ?? {})) {
    if (value == null || value === false) continue;
    if (/^on[A-Z]/.test(key) && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(),value);
    else node.setAttribute(key,value === true ? '' : String(value));
  }
  for (const item of items.flat(Infinity)) if (item != null && item !== false) node.append(item);
  return node;
}
export const link = (label,href,cls='') => h('a',{href,class:cls},label);
// Display a channel only when the project provides one. Never embed or fetch it.
export function communityLink(project) {
  if(!project.communicationUrl) return null;
  const url=new URL(project.communicationUrl);
  if(url.protocol!=='https:' || url.username || url.password) return null;
  return h('a',{href:url.href,rel:'noopener noreferrer',class:'community-link'},
    'Community · '+url.hostname+' ↗');
}
export const user = (data,id) => data.users.find(u=>u.id===id) ?? {id,name:'Contributor',bio:''};
export const scopeRows = (ctx,rows) => ctx.project ? rows.filter(r=>r.project===ctx.project.id) : rows;
export const isFieldNote = event => ['progress','approach','obstacle','outcome'].includes(event.type);
export function ago(date) {
  const seconds = Math.max(0, Math.floor((Date.now()-Date.parse(date))/1000));
  for (const [size,label] of [[86400,'d'],[3600,'h'],[60,'m'],[1,'s']]) {
    if (seconds >= size) return Math.floor(seconds/size)+label+' ago';
  }
  return 'just now';
}

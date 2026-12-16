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
// Public views only know the verified GitHub login. Never use a display name as a login.
export function avatar(person,cls='initials',ownUrl,label) {
  const initials=Array.from(person.name.replace(/^@/,'')).slice(0,2).join('').toUpperCase();
  const login=person.github;
  const publicUrl=login && /^[a-z0-9-]{1,39}$/i.test(login)
    ? 'https://avatars.githubusercontent.com/'+login+'?s=96' : null;
  const src=person.verified && !person.demo && (ownUrl || publicUrl);
  const picture=src ? h('img',{alt:'',referrerpolicy:'no-referrer',crossorigin:'anonymous',
    onError:event=>event.currentTarget.replaceWith(initials),src}) : initials;
  const attrs=label ? {role:'img',title:person.name,'aria-label':label} : {'aria-hidden':'true'};
  return h('span',{class:'user-avatar '+cls,...attrs},picture);
}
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

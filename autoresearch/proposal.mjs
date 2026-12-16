import { h,link } from './ui.mjs';
import { validateNewProject } from './schema.mjs';

function briefPreview(brief) {
  return h('details',{}, h('summary',{},'Task brief'),
    h('p',{},h('strong',{},'Scope · '),brief.scope),
    h('p',{},h('strong',{},'Out of scope · '),brief.exclusions),
    h('p',{},h('strong',{},'Evidence · '),brief.evidence),
    h('p',{},h('strong',{},'Done when · '),brief.doneWhen),
    brief.parts && h('ol',{},brief.parts.map(part=>h('li',{},part.focus,
      part.confirm && h('strong',{},' Independent confirmation requested.')))));
}

export function proposal(ctx) {
  const panel=h('details',{class:'panel proposal'});
  const output=h('div',{class:'proposal-result','aria-live':'polite'});
  const clear=()=>output.replaceChildren(h('p',{},'Check the file to see the project and its first question.'));
  const editor=h('textarea',{id:'manifest',spellcheck:'false',rows:15,maxlength:65536,
    placeholder:'Paste project JSON or load the example',onInput:clear});
  const error=text=>output.replaceChildren(h('p',{class:'issue',role:'alert'},text));
  function preview() {
    try {
      if(new TextEncoder().encode(editor.value).length>65536) throw new Error('Project files must fit in 64 KiB.');
      const p=validateNewProject(JSON.parse(editor.value));
      if(ctx.data.projects.some(old=>old.id===p.id)) throw new Error('This project ID is in use. Choose another ID for a new project.');
      const filename=p.id+'.json';
      const text=JSON.stringify(p,null,2)+'\n';
      if(new TextEncoder().encode(text).length>65536) throw new Error('The formatted file is larger than 64 KiB. Shorten it before downloading.');
      const save=h('button',{type:'button',class:'outline',onClick:()=>{
        const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
        const download=h('a',{href:url,download:filename});
        download.click();
        setTimeout(()=>URL.revokeObjectURL(url),2000);
      }},'Download '+filename);
      output.replaceChildren(h('h2',{},p.name),h('p',{},p.summary),
        h('div',{class:'actions'},h('span',{class:'pill'},p.status),'Project v'+p.version,p.tasks.length+' question'+(p.tasks.length===1?'':'s')),
        link(p.repository+' · '+p.revision.slice(0,8)+' ↗','https://github.com/'+p.repository+'/tree/'+p.revision),
        ...(p.steward ? [h('p',{class:'note'},'Proposed steward · @',p.steward)] : []),
        ...(p.communicationUrl ? [h('p',{class:'note'},'Community link · ',p.communicationUrl)] : []),
        h('strong',{},p.tasks[0].title,' · ',p.tasks[0].points,' pts'),h('p',{},p.tasks[0].question),
        ...(p.tasks[0].brief ? [briefPreview(p.tasks[0].brief)] : []),
        h('p',{class:'note'},'Format valid. Review the source and open a PR with this file in autoresearch/projects/. The PR check verifies the revision.'),
        h('div',{class:'actions'},save,link('Project files on GitHub ↗','https://github.com/autoethsearch/autoethsearch.org/tree/m/ethereum-autoresearch/autoresearch/projects')));
    } catch(e) {error(e.message);}
  }
  const example=h('button',{class:'outline',type:'button',onClick:async()=>{
    if(editor.value.trim()&&!confirm('Replace your draft with the Hegota example?')) return;
    example.disabled=true;
    const before=editor.value;
    try {
      const file=await fetch('/example.json');
      if(!file.ok) throw new Error();
      const text=await file.text();
      if(before===editor.value) {editor.value=text;preview();}
    } catch {error('Could not load the example. Try again.');}
    finally {example.disabled=false;}
  }},'Load Hegota example');
  clear();
  panel.append(h('summary',{},'Try a project file in your browser'),
    h('p',{class:'note'},'Use the same format checker as the task pool. This draft stays in your browser and disappears on reload.'),
    h('div',{class:'guide-columns'},h('div',{},h('label',{for:'manifest'},'New project JSON'),editor,
      h('div',{class:'actions'},h('button',{class:'primary',type:'button',onClick:preview},'Check file'),example)),output));
  return panel;
}

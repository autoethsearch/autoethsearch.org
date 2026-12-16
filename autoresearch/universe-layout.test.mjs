import test from 'node:test';
import assert from 'node:assert/strict';
import {loadCatalog} from './validate.mjs';
import {universe,matches} from './universe-layout.mjs';

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);

test('the catalog fits into deterministic, separately selectable project clusters',()=>{
  const projects=loadCatalog();
  const tasks=projects.flatMap(p=>p.tasks.map(t=>({...t,project:p.id,revision:p.revision})));
  const data={projects,tasks,results:[],leases:[]};
  const groups=universe(data);
  assert.deepEqual(groups,universe(structuredClone(data)));
  assert.deepEqual(groups.map(g=>g.project),projects);
  for(const {project,nodes} of groups) {
    assert.equal(nodes.length,project.tasks.length);
    for(const [i,n] of nodes.entries()) {
      const r=Math.hypot(n.x,n.y);
      assert.ok(r<=100);
      if(nodes.length<=22) for(const other of nodes.slice(i+1)) assert.ok(distance(n,other)>=18);
    }
  }
});

const ref={project:'a',revision:'edition',taskId:'build'};
const task={project:'a',revision:'edition',id:'build',question:'See src/Main.lean',status:'open'};
const report={...ref,id:'proof',title:'Prior result',status:'accepted',userId:'author'};
const lease={...ref,status:'active',userId:'worker'};
const data={
  projects:[{id:'a',name:'Copper'},{id:'b'}],
  tasks:[task,{...task,project:'b'},{...task,id:'child',dependsOn:['build','missing'],parentId:'proof'}],
  results:[report,{...report,id:'pending',status:'review',evidence:{paths:'tests/Example.lean'}},
    {...report,id:'old',revision:'earlier'},{...report,id:'hidden',withheld:true}],
  leases:[lease,{...lease,resultId:'pending',userId:'reviewer'},
    {...lease,status:'expired'},{...lease,revision:'earlier'},{...lease,resultId:'hidden'}],
  users:[{id:'author',name:'Neville'},{id:'worker',name:'Florence',github:'nightingale'}],
};

test('edges and live assignments respect projects, catalog revisions and public visibility',()=>{
  const original=structuredClone(data);
  const [a,b]=universe(data);
  assert.deepEqual(data,original);
  const [build,child,proof,pending,old]=a.nodes;
  assert.equal(a.nodes.length,5);
  assert.equal(b.nodes.length,1);
  assert.notEqual(b.nodes[0].key,build.key);
  assert.equal(b.edges.length,0);
  assert.equal(old.task,null);
  assert.equal(pending.status,'review');
  assert.equal(pending.task,task);
  assert.ok(distance(pending,build)<=build.step*1.01);
  assert.deepEqual(build.active,[data.leases[0]]);
  assert.deepEqual(pending.active,[data.leases[1]]);
  assert.equal([...a.nodes,...b.nodes].flatMap(n=>n.active).length,2);
  assert.deepEqual(a.edges,[
    {from:build,to:child,kind:'dependency'},{from:proof,to:child,kind:'follow-up'},
    {from:build,to:proof,kind:'report'},{from:build,to:pending,kind:'report'},
  ]);
});

test('search combines project, status, public contributors, paths and report text',()=>{
  const [build,,proof,pending,old]=universe(data)[0].nodes;
  assert.ok(matches(build,' Open  COPPER main.lean florence ',data));
  assert.ok(matches(build,'nightingale agent',data));
  assert.ok(matches(proof,'accepted neville prior',data));
  assert.ok(matches(pending,'review tests/example.lean reviewer',data));
  assert.ok(matches(old,'earlier report',data));
  assert.ok(!matches(old,'main.lean',data));
  assert.ok(!matches(proof,'tests/example.lean',data));
  assert.ok(matches(proof,'   ',data));
});

test('adding three projects to three existing clusters reflows the entire catalog',async()=>{
  const {arrange}=await import('./universe-sky.mjs');
  const projects=Array.from({length:6},(_,i)=>({id:'demo-'+i}));
  const tasks=projects.flatMap(p=>Array.from({length:19},(_,i)=>({id:String(i),project:p.id,revision:'a'})));
  const groups=universe({projects,tasks,leases:[],results:[]});
  assert.equal(groups.length,6);
  for(const [w,h] of [[320,720],[375,720],[768,720],[1440,640]]) {
    arrange(groups,w,h,{x:0,y:0,zoom:1});
    const nodes=groups.flatMap(g=>g.nodes);
    assert.equal(nodes.length,114);
    for(const n of nodes) {
      assert.ok(n.left>10&&n.left<w-10&&n.top>10&&n.top<h-10);
    }
    for(const [i,g] of groups.entries()) {
      for(const other of groups.slice(i+1)) {
        assert.ok(Math.hypot(g.cx-other.cx,g.cy-other.cy)>=g.r+other.r);
      }
    }
  }
});

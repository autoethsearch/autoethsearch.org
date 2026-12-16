import {randomUUID} from 'node:crypto';
import {isProjectRepository} from '../schema.mjs';

const minute=60_000;
const interval=15*minute;
const maxAge=20*minute;
const sha=/^[a-f0-9]{40}$/;

// GitHub resolves HEAD to the repository's default branch. The SHA media type
// avoids downloading commit messages, diff content and arbitrary project text.
async function head(repository,request) {
  if(!isProjectRepository(repository)||!/^[-\w.]+\/[-\w.]+$/.test(repository)||
      repository.split('/').some(part=>['.','..'].includes(part))) throw Error('Invalid repository');
  const response=await request('https://api.github.com/repos/'+repository+'/commits/HEAD',{
    headers:{Accept:'application/vnd.github.sha','User-Agent':'Autoethsearch-freshness'},
    signal:AbortSignal.timeout(12_000),redirect:'error',cache:'no-store'
  });
  if(response.status!==200) throw Error('Unavailable commit');
  const value=(await response.text()).trim();
  if(!sha.test(value)) throw Error('Invalid SHA');
  return value;
}

export function operations(db,projects,{monitor=false,request=fetch,now=Date.now,log=console.warn}={}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ar_heads (
      repository TEXT PRIMARY KEY, sha TEXT, checked INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ar_incidents (
      id TEXT PRIMARY KEY, scope TEXT NOT NULL, message TEXT NOT NULL,
      openedAt TEXT NOT NULL, resolvedAt TEXT, pause INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ar_active_pause ON ar_incidents(scope) WHERE pause=1 AND resolvedAt IS NULL;
  `);
  const active=new Set(projects.filter(p=>p.status==='active').map(p=>p.repository));
  const byId=new Map(projects.map(p=>[p.id,p]));
  const cached=db.prepare('SELECT sha,checked FROM ar_heads WHERE repository=?');
  const put=db.prepare('INSERT OR REPLACE INTO ar_heads(repository,sha,checked) VALUES(?,?,?)');
  const stopped=db.prepare("SELECT 1 FROM ar_incidents WHERE scope IN ('all',?) AND pause=1 AND resolvedAt IS NULL");
  const history=db.prepare(`SELECT id,scope,message,openedAt,resolvedAt,pause,
      CASE WHEN resolvedAt IS NULL THEN 'open' ELSE 'resolved' END AS status
      FROM ar_incidents ORDER BY resolvedAt IS NULL DESC,rowid DESC LIMIT 50`);
  let timer,inflight,closed=false;
  async function check(repository) {
    const row=cached.get(repository);
    const age=now()-row?.checked;
    if(age>=0&&age<(row.sha?interval:5*minute)) return;
    let value=null;
    try {value=await head(repository,request);}
    catch {log('Autoethsearch could not verify '+repository);}
    if(closed)return;
    put.run(repository,value,now());
    if(value&&row?.sha!==value&&projects.some(p=>p.status==='active'&&p.repository===repository&&p.revision!==value))
      log('Autoethsearch paused assignments for upstream drift in '+repository);
  }
  async function update() {
    // Limit parallelism and deduplicate repositories shared between projects.
    const queue=[...active];
    while(queue.length&&!closed) await Promise.all(queue.splice(0,4).map(check));
  }
  function refresh() {
    return inflight??=update().finally(()=>{inflight=null;});
  }
  function inspect({id,status,repository,revision}) {
    const row=cached.get(repository);
    const age=now()-row?.checked;
    const verified=age>=0&&age<maxAge&&sha.test(row?.sha);
    const state=status!=='active'||stopped.get(id)?'paused':
      !verified?'unverified':row.sha!==revision?'drift':'current';
    return {id,repository,revision,state,ready:state==='current',
      checkedAt:row?new Date(row.checked).toISOString():null,head:verified?row.sha:null};
  }
  function snapshot() {
    const rows=projects.map(inspect);
    const ready=rows.some(p=>p.ready);
    const paused=!!stopped.get('all');
    const mode=!ready?'paused':rows.some(p=>!p.ready)?'partial':'normal';
    return {ready,paused,mode,projects:rows,incidents:history.all(),
      limits:{upstreamIntervalMinutes:interval/minute,upstreamMaxAgeMinutes:maxAge/minute}};
  }
  function open(scope,message,pause=false) {
    if(scope!=='all'&&!byId.has(scope))throw Error('Unknown project');
    if(typeof message!=='string'||!message.trim()||message.length>240||/[<>\p{Cc}\p{Bidi_Control}]/u.test(message))
      throw Error('Provide a short, public plain-text message');
    const id=randomUUID();
    db.prepare('INSERT INTO ar_incidents(id,scope,message,openedAt,pause) VALUES(?,?,?,?,?)')
      .run(id,scope,message.trim(),new Date(now()).toISOString(),Number(pause));
    return id;
  }
  function closeIncident(id) {
    const result=db.prepare('UPDATE ar_incidents SET resolvedAt=? WHERE id=? AND resolvedAt IS NULL')
      .run(new Date(now()).toISOString(),id);
    if(!result.changes)throw Error('No matching open incident');
  }
  if(monitor) {
    const tick=()=>refresh().catch(()=>log('Autoethsearch freshness check failed'));
    tick();
    timer=setInterval(tick,minute);
    timer.unref();
  }
  return {snapshot,refresh,ready:id=>byId.has(id)&&inspect(byId.get(id)).ready,
    open,closeIncident,close(){closed=true;clearInterval(timer);}};
}

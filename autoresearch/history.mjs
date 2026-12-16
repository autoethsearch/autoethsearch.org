import {createHash} from 'node:crypto';
import {check} from './auth.mjs';

const day=86_400_000;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

// Daily, content-addressed public checkpoints. Never freeze mutable research
// text, account details, notes or reviewer identities in an immutable export.
export function history(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS ar_exports (
    date TEXT PRIMARY KEY, sha256 TEXT UNIQUE NOT NULL, createdAt TEXT NOT NULL,
    size INTEGER NOT NULL, bytes TEXT NOT NULL
  ) STRICT`);
  let lastDate;
  function checkpoint(state,createdAt,current) {
    const date=createdAt.slice(0,10);
    if(date===lastDate||db.isTransaction) return;
    if(!db.prepare('SELECT 1 FROM ar_exports WHERE date=?').get(date)) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if(!current()) {
          db.exec('ROLLBACK');
          return;
        }
        const audit=db.prepare('SELECT seq,hash FROM ar_audit ORDER BY seq DESC LIMIT 1').get()??null;
        const projects=state.projects.map(({id,repository,revision,status,version=1,sources=[]})=>({
          id,repository,revision,status,version,sources:sources.map(({repository,revision})=>({repository,revision})),
          points:state.awards.filter(a=>a.project===id).reduce((total,a)=>total+a.points,0),
        }));
        const tasks=state.tasks.map(({id,project,revision,sourceRevision,status,activeCount,slots,points,kind})=>
          ({id,project,revision,sourceRevision,status,activeCount,slots,points,kind}));
        const results=state.results.map(({id,project,revision,sourceRevision,taskId,status,withheld,voteCount})=>
          ({id,project,revision,sourceRevision,taskId,status,withheld,voteCount}));
        const bytes=JSON.stringify({schemaVersion:1,createdAt,audit,projects,tasks,results});
        db.prepare('INSERT OR IGNORE INTO ar_exports VALUES(?,?,?,?,?)').run(
          date,digest(bytes),createdAt,Buffer.byteLength(bytes),bytes);
        db.prepare('DELETE FROM ar_exports WHERE date<?').run(new Date(Date.parse(date)-89*day).toISOString().slice(0,10));
        db.exec('COMMIT');
      } catch(error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    lastDate=date;
  }
  return checkpoint;
}

export function readExport(db,path,query,limit,offset) {
  check(!query.has('project'),400,'Public checkpoints span all projects.');
  if(path==='/api/exports') {
    const total=db.prepare('SELECT count(*) AS total FROM ar_exports').get().total;
    const items=db.prepare('SELECT sha256,createdAt,size FROM ar_exports ORDER BY date DESC LIMIT ? OFFSET ?')
      .all(limit,offset).map(r=>({...r,url:'/api/v1/exports/'+r.sha256}));
    return {items,total,offset,limit};
  }
  const sha=path.slice('/api/exports/'.length);
  const row=/^[a-f0-9]{64}$/.test(sha)&&db.prepare('SELECT bytes FROM ar_exports WHERE sha256=?').get(sha);
  check(row,404,'Public checkpoint not found.');
  check(digest(row.bytes)===sha,500,'Public checkpoint failed integrity verification.');
  return JSON.parse(row.bytes);
}

// Keyset pagination stays stable while new submissions appear at the front.
// Inputs are bound values. The SQL identifiers are fixed by this table.
const tables=new Map([
  ['/api/events','ar_events'],['/api/field-notes','ar_events'],
  ['/api/leases','ar_leases'],['/api/results','ar_results'],['/api/questions','ar_questions'],
]);

export function historyPage(db,path,query,limit,offset,read) {
  const table=tables.get(path);
  if(!table) return null;
  const project=query.get('project')||'all';
  const cursor=query.get('cursor');
  const conditions=[],args=[];
  if(project!=='all') {
    check(db.prepare("SELECT 1 FROM ar_projects WHERE id=? AND status!='removed'").get(project),404,'Unknown project.');
    conditions.push('project=?');
    args.push(project);
  }
  if(path==='/api/field-notes') conditions.push("type IN ('progress','approach','outcome','obstacle')");
  const filter=()=>conditions.length?' WHERE '+conditions.join(' AND '):'';
  const total=db.prepare('SELECT count(*) AS n FROM '+table+filter()).get(...args).n;
  if(cursor!==null) {
    check(!offset&&cursor.length<=64,400,'Use a valid cursor without an offset.');
    const row=db.prepare('SELECT rowid AS position FROM '+table+filter()+(conditions.length?' AND ':' WHERE ')+'id=?')
      .get(...args,cursor);
    check(row,400,'Unknown cursor.');
    conditions.push('rowid<?');
    args.push(row.position);
  }
  const select='SELECT id FROM '+table+filter()+' ORDER BY rowid DESC LIMIT ? OFFSET ?';
  args.push(limit+1,offset);
  const rows=read(table,select,args);
  const items=rows.slice(0,limit);
  return {items,total,offset,limit,nextCursor:rows.length>limit?items.at(-1).id:null};
}

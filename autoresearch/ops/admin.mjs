// Host access is the authorization boundary. Never route these actions via HTTP.
import {DatabaseSync} from 'node:sqlite';
import {statSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {operations} from './control.mjs';
import {decisions} from '../decisions.mjs';
import {removeMessage} from '../commons.mjs';
import {Engine} from '../engine.mjs';
import {appendAudit,verifyAudit} from '../audit.mjs';

export function administer(db,args,actor) {
  const [action,id,value,detail]=args;
  if(actor&&!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(actor))throw Error('Use a GitHub login for OPS_ACTOR');
  const who=actor||'operator';
  const need=length=>{
    if(args.length!==length||args.some(a=>!a||!a.trim()||a.length>240||/[<>\p{Cc}\p{Bidi_Control}]/u.test(a)))
      throw Error('Check command arguments. Supply IDs and short, plain-text public reasons.');
  };
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  if(action==='verify')return verifyAudit(db);
  if(action==='issues')return db.prepare("SELECT id,project,resultId,type,createdAt FROM ar_issues WHERE status='open' ORDER BY createdAt").all();
  if(action==='inspect') {
    need(2);
    return db.prepare('SELECT * FROM ar_issues WHERE id=?').get(id)??null;
  }
  if(action==='remove-message') {
    need(2);
    const engine=new Engine(db,[],{sync:false});
    engine._atomic(at=>removeMessage(db,id,who,at));
    return {ok:true};
  }
  if(action==='decisions') {
    need(id?2:1);
    const params=new URLSearchParams({status:'pending',limit:'100'});
    if(id)params.set('project',id);
    return decisions(db).list(params);
  }
  if(['steward','unsteward','rule'].includes(action)) {
    need({steward:5,unsteward:3,rule:4}[action]);
    return decisions(db).administer(actor,args);
  }
  if(action==='queue')return {
    questions:db.prepare("SELECT id,project,title,question,createdAt FROM ar_questions WHERE status='pending'").all(),
    decisions:db.prepare(`SELECT r.id,r.project,r.title,r.createdAt,
        CASE WHEN m.severity='critical' OR max(b.severity='critical') THEN 'critical' ELSE 'high' END AS severity,
        count(CASE WHEN b.verified=1 AND v.verdict='accept' THEN 1 END) AS accepts,
        count(CASE WHEN b.verified=1 AND v.verdict='revise' THEN 1 END) AS revisions
      FROM ar_results r LEFT JOIN ar_metadata m ON m.resultId=r.id
      LEFT JOIN ar_reviews v ON v.resultId=r.id
      LEFT JOIN ar_ballots b ON b.leaseId=v.leaseId AND b.verified=1
      WHERE r.status='review' AND coalesce(m.withheld,0)=0 GROUP BY r.id
      HAVING m.severity IN ('high','critical') OR max(b.severity IN ('high','critical'))`).all()
  };
  if(['status','pause','notice','close'].includes(action)) {
    const projects=db.prepare("SELECT * FROM ar_projects WHERE status!='removed'").all();
    const ops=operations(db,projects);
    if(action==='status')return ops.snapshot();
    db.exec('BEGIN IMMEDIATE');
    try {
      need(action==='close'?2:3);
      let ref=id;
      if(action==='close')ops.closeIncident(id);
      else ref=ops.open(id,value,action==='pause');
      appendAudit(db,who,action,ref);
      db.exec('COMMIT');
      return {id:ref};
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  if(!['issue','triage','revoke','redact','correct','resolve'].includes(action))
    throw Error('Available commands: status, pause, notice, close, verify, issues, inspect, queue, remove-message, decisions, steward, unsteward, rule, issue, triage, revoke, redact, correct, resolve');
  need(action==='resolve'?4:3);
  if(action==='resolve'&&(!actor||!db.prepare('SELECT 1 FROM users WHERE github=? COLLATE NOCASE AND providerId IS NOT NULL AND demo=0').get(actor)))
    throw Error('Set OPS_ACTOR to your verified GitHub login for an independent decision');
  const engine=new Engine(db,[],{sync:false});
  if(action==='resolve')engine.resolve(id,value,detail,who);
  else engine[action](id,value,who);
  return {ok:true};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {DB_PATH,OPS_ACTOR}=process.env;
  if(!DB_PATH||!statSync(DB_PATH).isFile())throw Error('Set DB_PATH to the application database');
  const db=new DatabaseSync(DB_PATH);
  try {
    const result=administer(db,process.argv.slice(2),OPS_ACTOR);
    console.log(JSON.stringify(result));
    if(result?.ok===false)process.exitCode=1;
  } finally {db.close();}
}

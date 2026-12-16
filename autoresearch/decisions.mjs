import {randomUUID} from 'node:crypto';
import {check,line} from './auth.mjs';
import {appendAudit} from './audit.mjs';

const iso=time=>new Date(time).toISOString();
const hour=3600000;
const canonical=text=>text.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();

// A manifest may nominate a steward. Authority lives only in this operator-managed
// binding to an immutable GitHub identity, a local account and a particular pin.
const schema=`
  CREATE TABLE IF NOT EXISTS ar_stewards (
    project TEXT PRIMARY KEY REFERENCES ar_projects(id), revision TEXT NOT NULL,
    userId TEXT NOT NULL REFERENCES users(id), providerId TEXT NOT NULL,
    confirmedAt TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS ar_decisions (
    id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES ar_projects(id), revision TEXT NOT NULL,
    taskId TEXT, question TEXT NOT NULL, questionKey TEXT NOT NULL, options TEXT NOT NULL,
    evidence TEXT NOT NULL, askedBy TEXT NOT NULL, askedAt TEXT NOT NULL,
    choice INTEGER, reason TEXT, ruledBy TEXT, ruledById TEXT, ruledAt TEXT, role TEXT,
    FOREIGN KEY(project,revision,taskId) REFERENCES ar_tasks(project,revision,id)
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS ar_decision_key ON ar_decisions(project,revision,ifnull(taskId,''),questionKey);
  CREATE INDEX IF NOT EXISTS ar_decision_quota ON ar_decisions(askedBy,askedAt);
  CREATE TABLE IF NOT EXISTS ar_decision_requests (
    decisionId TEXT NOT NULL REFERENCES ar_decisions(id), userId TEXT NOT NULL,
    PRIMARY KEY(decisionId,userId)
  ) STRICT;
`;
const verified=`providerId IS NOT NULL AND demo=0 AND github IS NOT NULL`;
const scopedStewards=`SELECT s.project,s.revision,s.userId,u.github,s.confirmedAt
  FROM ar_stewards s JOIN ar_projects p ON p.id=s.project AND p.revision=s.revision
  JOIN users u ON u.id=s.userId AND u.providerId=s.providerId
  WHERE p.status!='removed' AND u.demo=0 AND u.github IS NOT NULL`;
const fields=`d.id,d.project,d.revision,d.taskId,d.question,d.options,d.evidence,d.askedBy,d.askedAt,
  d.choice,d.reason,d.ruledBy,d.ruledById,d.ruledAt,d.role,
  (SELECT count(*) FROM ar_decision_requests r WHERE r.decisionId=d.id) AS requests`;
function pageNumber(value,fallback,min,max) {
  if(value===null)return fallback;
  check(/^\d+$/.test(value)&&+value>=min&&+value<=max,400,'Choose a valid page size and offset.');
  return +value;
}

export function decisions(db,now=Date.now) {
  db.exec(schema);
  const query=sql=>db.prepare(sql);
  function atomic(fn) {
    // The API may already hold the outer idempotency transaction.
    if(db.isTransaction)return fn();
    db.exec('BEGIN IMMEDIATE');
    try {
      const result=fn();
      db.exec('COMMIT');
      return result;
    } catch(error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function current(project,revision,taskId) {
    check(query("SELECT 1 FROM ar_projects WHERE id=? AND revision=? AND status='active'").get(project,revision),
      409,'Choose an active project at its current revision.');
    if(taskId)check(query('SELECT 1 FROM ar_tasks WHERE project=? AND revision=? AND id=? AND listed=1').get(project,revision,taskId),
      409,'Choose a current task in this project.');
  }
  function publicItem(row) {
    const options=JSON.parse(row.options);
    return {...row,options,status:row.ruledAt?'ruled':'pending',answer:row.choice?options[row.choice-1]:null,
      waitSeconds:Math.max(0,Math.floor(((row.ruledAt?Date.parse(row.ruledAt):now())-Date.parse(row.askedAt))/1000))};
  }
  const item=id=>publicItem(query(`SELECT ${fields} FROM ar_decisions d WHERE d.id=?`).get(id));

  function list(params=new URLSearchParams()) {
    const project=params.get('project'),taskId=params.get('taskId'),revision=params.get('revision'),status=params.get('status');
    const offset=pageNumber(params.get('offset'),0,0,Number.MAX_SAFE_INTEGER),limit=pageNumber(params.get('limit'),20,1,100);
    check(!status||['pending','ruled'].includes(status),400,'Choose pending or ruled.');
    const args=[];
    let from=`FROM ar_decisions d JOIN ar_projects p ON p.id=d.project WHERE p.status!='removed'`;
    if(project&&project!=='all'){from+=' AND d.project=?';args.push(line(project,100));}
    if(revision){from+=' AND d.revision=?';args.push(line(revision,64));}
    else from+=' AND d.revision=p.revision';
    if(taskId){from+=' AND (d.taskId IS NULL OR d.taskId=?)';args.push(line(taskId,100));}
    if(status)from+=status==='pending'?' AND d.ruledAt IS NULL':' AND d.ruledAt IS NOT NULL';
    const total=query('SELECT count(*) AS n '+from).get(...args).n;
    const items=query(`SELECT ${fields} ${from} ORDER BY d.ruledAt IS NULL DESC,d.ruledAt DESC,d.askedAt,d.id LIMIT ? OFFSET ?`)
      .all(...args,limit,offset).map(publicItem);
    const stewards=query(scopedStewards+' ORDER BY s.project').all()
      .filter(s=>(!project||project==='all'||s.project===project)&&(!revision||s.revision===revision));
    return {items,total,offset,limit,stewards};
  }

  function ask(userId,agent,body) {
    const project=line(body.project,100),revision=line(body.revision,64);
    const taskId=body.taskId==null?null:line(body.taskId,100);
    const question=line(body.question,300),evidence=line(body.evidence,1000),key=canonical(question);
    check(Array.isArray(body.options)&&body.options.length>=2&&body.options.length<=5,400,'Give two to five alternatives.');
    const options=body.options.map(o=>line(o,200));
    check(new Set(options.map(canonical)).size===options.length,400,'Give distinct alternatives.');
    return atomic(()=>{
      const time=now(),at=iso(time);
      if(agent) {
        const leaseId=line(body.leaseId,64);
        check(agent.userId===userId&&(agent.project==='all'||agent.project===project)&&(!agent.target||agent.target===taskId)&&!agent.result&&taskId&&
          query(`SELECT 1 FROM ar_leases l JOIN assignment_keys k ON k.leaseId=l.id JOIN ar_activity a ON a.leaseId=l.id
            WHERE l.id=? AND k.agentId=? AND l.userId=? AND l.project=? AND l.revision=? AND l.taskId=?
            AND l.status='active' AND l.resultId IS NULL AND l.expiresAt>? AND a.hardDeadline>?
            AND a.lastHeartbeat>? AND a.lastProgress>?`)
          .get(leaseId,agent.id,userId,project,revision,taskId,at,at,iso(time-hour),iso(time-3*hour)),
          403,'Use this connection’s active research assignment.');
      } else check(query('SELECT 1 FROM users WHERE id=? AND '+verified).get(userId),403,'Sign in with GitHub to ask for a ruling.');
      current(project,revision,taskId);
      const existing=query(`SELECT id FROM ar_decisions WHERE project=? AND revision=? AND ifnull(taskId,'')=ifnull(?,'') AND questionKey=?`)
        .get(project,revision,taskId,key);
      const id=existing?.id??randomUUID();
      if(!existing) {
        check(query('SELECT count(*) AS n FROM ar_decisions WHERE askedBy=? AND askedAt>?').get(userId,iso(time-24*hour)).n<5,
          429,'You can raise five new questions per day.');
        query(`INSERT INTO ar_decisions(id,project,revision,taskId,question,questionKey,options,evidence,askedBy,askedAt)
          VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,project,revision,taskId,question,key,JSON.stringify(options),evidence,userId,at);
      }
      if(query('INSERT OR IGNORE INTO ar_decision_requests VALUES(?,?)').run(id,userId).changes)
        appendAudit(db,userId,existing?'decision-repeat':'decision-ask',id,at);
      return {...item(id),duplicate:!!existing};
    });
  }

  function record(userId,body,role) {
    const id=line(body.id,64),reason=line(body.reason,600),choice=body.choice;
    const row=query('SELECT * FROM ar_decisions WHERE id=?').get(id);
    check(row,404,'Decision request not found.');
    current(row.project,row.revision,row.taskId);
    const person=query('SELECT github FROM users WHERE id=? AND '+verified).get(userId);
    check(person&&(role==='operator'||query(scopedStewards+' AND s.project=? AND s.userId=?').get(row.project,userId)),
      403,'Only a confirmed project steward can record a ruling here.');
    check(Number.isInteger(choice)&&choice>=1&&choice<=JSON.parse(row.options).length,400,'Choose one of the proposed alternatives.');
    const at=iso(now());
    check(query(`UPDATE ar_decisions SET choice=?,reason=?,ruledBy=?,ruledById=?,ruledAt=?,role=? WHERE id=? AND ruledAt IS NULL`)
      .run(choice,reason,person.github,userId,at,role,id).changes,409,'A ruling has already been recorded.');
    appendAudit(db,userId,'decision-'+role,id+':'+choice,at);
    return item(id);
  }
  function rule(userId,agent,body) {
    check(!agent,403,'Rulings require a human sign-in.');
    return atomic(()=>record(userId,body,'steward'));
  }
  // Host-only entry point, never registered as an HTTP action.
  function administer(actor,args) {
    const [action,id]=args;
    return atomic(()=>{
      const operator=query('SELECT id FROM users WHERE github=? COLLATE NOCASE AND '+verified).get(actor??null);
      check(operator,403,'Set OPS_ACTOR to your verified GitHub login.');
      if(action==='rule') {
        const [,,choice,reason]=args;
        return record(operator.id,{id,choice:Number(choice),reason},'operator');
      }
      const [,,revision,login,provider]=args;
      const at=iso(now());
      if(action==='unsteward') {
        check(query('DELETE FROM ar_stewards WHERE project=? AND revision=?').run(id,revision).changes,404,'No such confirmation.');
        appendAudit(db,operator.id,'steward-remove',id+':'+revision,at);
        return {ok:true};
      }
      check(action==='steward',400,'Unknown steward action.');
      current(id,revision);
      const candidate=query('SELECT id FROM users WHERE github=? COLLATE NOCASE AND providerId=? AND '+verified).get(login,provider);
      check(candidate,400,'The verified GitHub account does not match that login and provider ID.');
      query('INSERT OR REPLACE INTO ar_stewards VALUES(?,?,?,?,?)').run(id,revision,candidate.id,provider,at);
      appendAudit(db,operator.id,'steward-confirm',[id,revision,candidate.id].join(':'),at);
      return query(scopedStewards+' AND s.project=?').get(id);
    });
  }
  function rulings(lease) {
    if(!lease||lease.resultId)return [];
    return query(`SELECT d.id,d.project,d.revision,d.taskId,d.question,json_extract(d.options,'$['||(d.choice-1)||']') AS answer,
      d.reason,d.ruledBy,d.ruledById,d.ruledAt,d.role FROM ar_decisions d
      JOIN ar_projects p ON d.project=p.id AND d.revision=p.revision
      JOIN ar_tasks t ON t.project=p.id AND t.revision=p.revision AND t.id=? AND t.listed=1
      WHERE p.id=? AND p.revision=? AND p.status='active' AND (d.taskId IS NULL OR d.taskId=t.id)
      AND d.ruledAt IS NOT NULL ORDER BY d.ruledAt DESC,d.id LIMIT 10`).all(lease.taskId,lease.project,lease.revision);
  }
  return {list,ask,rule,rulings,administer};
}

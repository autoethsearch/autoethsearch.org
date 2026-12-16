import { isDeepStrictEqual } from 'node:util';
import { briefWarnings } from './schema.mjs';
import { assignPart, coverage, reviewPreference } from './matching.mjs';
import { commonsSchema, handoff, retry, removeMessage } from './commons.mjs';
import { prerequisites } from './evidence.mjs';
import { randomUUID } from 'node:crypto';
import { POINTS, validateProject } from './validate.mjs';

import { appendAudit, initAudit } from './audit.mjs';
import { historyPage } from './history.mjs';
import { assess, methods, plain, preferences, severities, severity, similar } from './research.mjs';

// Callers authenticate users and check token scope. Lease ownership is rechecked here.
const schema = `
CREATE TABLE IF NOT EXISTS ar_projects (
  id TEXT PRIMARY KEY, repository TEXT NOT NULL, revision TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','paused','removed'))
) STRICT;
CREATE TABLE IF NOT EXISTS ar_tasks (
  project TEXT NOT NULL REFERENCES ar_projects(id), revision TEXT NOT NULL, id TEXT NOT NULL,
  title TEXT NOT NULL, question TEXT NOT NULL, kind TEXT NOT NULL, points INTEGER NOT NULL,
  listed INTEGER NOT NULL, parentId TEXT UNIQUE REFERENCES ar_results(id),
  PRIMARY KEY (project,revision,id)
) STRICT;
CREATE TABLE IF NOT EXISTS ar_leases (
  id TEXT PRIMARY KEY, userId TEXT NOT NULL, project TEXT NOT NULL, revision TEXT NOT NULL,
  taskId TEXT NOT NULL, resultId TEXT REFERENCES ar_results(id),
  createdAt TEXT NOT NULL, expiresAt TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','expired','released','submitted')),
  FOREIGN KEY (project,revision,taskId) REFERENCES ar_tasks(project,revision,id)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS ar_one_per_person ON ar_leases(userId) WHERE status='active';
DROP INDEX IF EXISTS ar_one_per_task;
CREATE UNIQUE INDEX IF NOT EXISTS ar_one_per_review ON ar_leases(resultId) WHERE status='active' AND resultId IS NOT NULL;
CREATE TABLE IF NOT EXISTS ar_sources (
  leaseId TEXT PRIMARY KEY REFERENCES ar_leases(id), sourceRevision TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS ar_briefs (
  project TEXT NOT NULL,revision TEXT NOT NULL,taskId TEXT NOT NULL,brief TEXT NOT NULL,
  PRIMARY KEY(project,revision,taskId),
  FOREIGN KEY(project,revision,taskId) REFERENCES ar_tasks(project,revision,id)
) STRICT;
CREATE TABLE IF NOT EXISTS ar_parts (
  leaseId TEXT PRIMARY KEY REFERENCES ar_leases(id),partId TEXT NOT NULL,confirmation INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS ar_families (
  leaseId TEXT PRIMARY KEY REFERENCES ar_leases(id),family TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS ar_inputs (
  leaseId TEXT NOT NULL REFERENCES ar_leases(id), reportId TEXT NOT NULL REFERENCES ar_results(id),
  PRIMARY KEY(leaseId,reportId)
) STRICT;
CREATE INDEX IF NOT EXISTS ar_input_report ON ar_inputs(reportId);
CREATE TABLE IF NOT EXISTS ar_rechecks (
  leaseId TEXT PRIMARY KEY REFERENCES ar_leases(id)
) STRICT;
CREATE TABLE IF NOT EXISTS ar_requests (
  userId TEXT NOT NULL, requestId TEXT NOT NULL, selection TEXT NOT NULL, leaseId TEXT REFERENCES ar_leases(id),
  PRIMARY KEY(userId,requestId)
) STRICT;
CREATE TABLE IF NOT EXISTS ar_results (
  id TEXT PRIMARY KEY, leaseId TEXT NOT NULL UNIQUE REFERENCES ar_leases(id),
  project TEXT NOT NULL, revision TEXT NOT NULL, taskId TEXT NOT NULL, userId TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL, followUp TEXT, createdAt TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('finding','negative')),
  status TEXT NOT NULL CHECK(status IN ('review','accepted','revise')),
  FOREIGN KEY (project,revision,taskId) REFERENCES ar_tasks(project,revision,id)
) STRICT;
DROP INDEX IF EXISTS ar_current_report;
CREATE TABLE IF NOT EXISTS ar_reviews (
  resultId TEXT NOT NULL REFERENCES ar_results(id), leaseId TEXT NOT NULL UNIQUE REFERENCES ar_leases(id),
  userId TEXT NOT NULL, body TEXT NOT NULL, createdAt TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK(verdict IN ('accept','revise')),
  PRIMARY KEY(resultId,userId)
) STRICT;
CREATE TABLE IF NOT EXISTS ar_events (
  id TEXT PRIMARY KEY, project TEXT NOT NULL, revision TEXT NOT NULL, taskId TEXT NOT NULL,
  resultId TEXT REFERENCES ar_results(id), userId TEXT NOT NULL, createdAt TEXT NOT NULL,
  type TEXT NOT NULL, text TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS ar_awards (
  id TEXT PRIMARY KEY, project TEXT NOT NULL, userId TEXT NOT NULL,
  points INTEGER NOT NULL CHECK(points>0), resultId TEXT NOT NULL REFERENCES ar_results(id),
  createdAt TEXT NOT NULL, UNIQUE(resultId,userId)
) STRICT;
CREATE TABLE IF NOT EXISTS ar_schedule (
  project TEXT NOT NULL, revision TEXT NOT NULL, synthesis INTEGER NOT NULL,
  PRIMARY KEY(project,revision)
) STRICT;
CREATE TABLE IF NOT EXISTS ar_policy (
  project TEXT NOT NULL, revision TEXT NOT NULL, taskId TEXT NOT NULL,
  slots INTEGER NOT NULL, priority INTEGER NOT NULL, methods TEXT NOT NULL, dependsOn TEXT NOT NULL,
  PRIMARY KEY(project,revision,taskId)
) STRICT;
CREATE TABLE IF NOT EXISTS ar_activity (
  leaseId TEXT PRIMARY KEY REFERENCES ar_leases(id), method TEXT NOT NULL, lead INTEGER NOT NULL,
  lastHeartbeat TEXT NOT NULL, hardDeadline TEXT NOT NULL, extensions INTEGER NOT NULL,
  lastProgress TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS ar_metadata (
  resultId TEXT PRIMARY KEY REFERENCES ar_results(id), severity TEXT NOT NULL,
  evidence TEXT NOT NULL, followUps TEXT NOT NULL,
  correction TEXT, adjudication TEXT, withheld INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS ar_ballots (
  leaseId TEXT PRIMARY KEY REFERENCES ar_leases(id), verified INTEGER NOT NULL, severity TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS ar_reversals (
  awardId TEXT PRIMARY KEY REFERENCES ar_awards(id), createdAt TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS ar_questions (
  id TEXT PRIMARY KEY, project TEXT NOT NULL, revision TEXT NOT NULL, userId TEXT NOT NULL,
  title TEXT NOT NULL, question TEXT NOT NULL, createdAt TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined')), taskId TEXT UNIQUE,
  parentId TEXT REFERENCES ar_results(id)
) STRICT;
CREATE TABLE IF NOT EXISTS ar_issues (
  id TEXT PRIMARY KEY, project TEXT NOT NULL, resultId TEXT REFERENCES ar_results(id),
  type TEXT NOT NULL, userId TEXT NOT NULL, body TEXT NOT NULL, createdAt TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('open','resolved'))
) STRICT;
CREATE TABLE IF NOT EXISTS ar_preferences (userId TEXT PRIMARY KEY, settings TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS ar_result_task ON ar_results(project,revision,taskId);
CREATE INDEX IF NOT EXISTS ar_active ON ar_leases(project,revision,taskId) WHERE status='active';
CREATE INDEX IF NOT EXISTS ar_events_project ON ar_events(project);
CREATE INDEX IF NOT EXISTS ar_questions_project ON ar_questions(project);
CREATE INDEX IF NOT EXISTS ar_leases_project ON ar_leases(project);
CREATE INDEX IF NOT EXISTS ar_results_project ON ar_results(project);
CREATE INDEX IF NOT EXISTS ar_reviews_by_user ON ar_reviews(userId);
`;

const hour=3600000;
const iso=ms=>new Date(ms).toISOString();
const id=()=>randomUUID();
const omitNull=row=>Object.fromEntries(Object.entries(row).filter(([,v])=>v!==null));
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const key=({project,revision,taskId})=>JSON.stringify([project,revision,taskId]);
function group(rows,by) {
  const result=new Map();
  for(const row of rows) {
    const k=by(row);
    if(!result.has(k)) result.set(k,[]);
    result.get(k).push(row);
  }
  return result;
}
// The catalog revision identifies the task and its terms. A separate commit
// identifies the code examined. Legacy leases used the catalog commit itself.
const leaseFields=`SELECT l.*,coalesce(src.sourceRevision,l.revision) AS sourceRevision,
  part.partId,part.confirmation,(SELECT 1 FROM ar_rechecks WHERE leaseId=l.id) AS needsRecheck,a.method,a.lead,a.lastHeartbeat,a.hardDeadline,a.extensions,a.lastProgress
  FROM ar_leases l LEFT JOIN ar_sources src ON src.leaseId=l.id
  LEFT JOIN ar_activity a ON a.leaseId=l.id LEFT JOIN ar_parts part ON part.leaseId=l.id`;
function leaseView(row) {
  const data=omitNull(row);
  data.lead=!!data.lead;
  if(data.partId)data.confirmation=!!data.confirmation;
  if(data.hardDeadline) data.graceUntil=iso(Date.parse(data.hardDeadline)+hour);
  return data;
}
function matchSource(lease,report) {
  if(report.sourceRevision===undefined&&lease.sourceRevision===lease.revision)return;
  if(report.sourceRevision!==lease.sourceRevision)
    fail(409,'Verify the assignment commit and send its exact sourceRevision with the report.');
}
function identity(value) {
  if(typeof value!=='string' || !value.isWellFormed() || !value || value.length>200 || /[\s\p{Cc}]/u.test(value))
    fail(401,'Sign in to continue.');
}
function countVotes(result,verdict) {
  return result.reviews.filter(v=>v.verified && v.verdict===verdict);
}

export class Engine {
  constructor(db, projects, {now=Date.now, random=Math.random, sync=true, ops, verified}={}) {
    this.db=db;
    this.now=now;
    this.random=random;
    this.ops=ops;
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    db.exec(schema);
    db.exec(commonsSchema);
    initAudit(db);
    const accounts=!!this._get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'");
    this.verified=verified??(userId=>accounts && !!this._get(
      'SELECT 1 FROM users WHERE id=? AND (providerId IS NOT NULL OR demo=1)',userId));
    this._atomic(now=>{
      // Preserve the original deadline of in-flight assignments after migration.
      this._run(`INSERT OR IGNORE INTO ar_activity
        SELECT l.id,t.kind,0,?,l.expiresAt,0,? FROM ar_leases l JOIN ar_tasks t
        ON t.project=l.project AND t.revision=l.revision AND t.id=l.taskId WHERE l.status='active'`,now,now);
      this._run("UPDATE ar_events SET text='Submitted a review.' WHERE type='review' AND text!='Submitted a review.'");
      this._run(`UPDATE ar_events SET text='Independent review in progress.'
        WHERE resultId IS NOT NULL AND type IN ('progress','approach','outcome','obstacle')
          AND text NOT IN ('Withheld','Independent review in progress.')`);
      if(sync) this._sync(projects,now);
    });
  }
  _get(sql,...args) {return this.db.prepare(sql).get(...args);}
  _all(sql,...args) {return this.db.prepare(sql).all(...args);}
  _run(sql,...args) {return this.db.prepare(sql).run(...args);}
  _atomic(fn) {
    const nested=this.db.isTransaction;
    this.db.exec(nested?'SAVEPOINT ar_action':'BEGIN IMMEDIATE');
    try {
      const now=iso(this.now());
      // A contributor still checking in gets one hour to submit completed work.
      this._run(`UPDATE ar_leases SET expiresAt=strftime('%Y-%m-%dT%H:%M:%fZ',expiresAt,'+1 hour')
        WHERE status='active' AND expiresAt<=? AND EXISTS(
          SELECT 1 FROM ar_activity a WHERE a.leaseId=ar_leases.id AND a.hardDeadline=ar_leases.expiresAt
          AND a.lastHeartbeat>? AND a.lastProgress>?
        )`,now,iso(Date.parse(now)-hour),iso(Date.parse(now)-3*hour));
      const expired=this._all(`UPDATE ar_leases SET status='expired'
        WHERE status='active' AND (expiresAt<=? OR EXISTS (
          SELECT 1 FROM ar_activity WHERE leaseId=ar_leases.id AND (lastHeartbeat<=? OR lastProgress<=?)
        )) RETURNING *`,now,iso(Date.parse(now)-hour),iso(Date.parse(now)-3*hour));
      for(const lease of expired) this._event(lease,now,'expire','Assignment expired.');
      const result=fn(now);
      this.db.exec(nested?'RELEASE ar_action':'COMMIT');
      return result;
    } catch(error) {
      this.db.exec(nested?'ROLLBACK TO ar_action; RELEASE ar_action':'ROLLBACK');
      throw error;
    }
  }
  _sync(projects,now) {
    const seen = new Set();
    this._run("UPDATE ar_projects SET status='removed'");
    this._run('UPDATE ar_tasks SET listed=0');
    for (const p of projects) {
      validateProject(p);
      if (seen.has(p.id)) fail(400,'Duplicate project ID.');
      seen.add(p.id);
      const old = this._get('SELECT repository FROM ar_projects WHERE id=?',p.id);
      if (old && old.repository !== p.repository) fail(409,'A project ID cannot change repositories.');
      this._run(`INSERT INTO ar_projects VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET
                 revision=excluded.revision,status=excluded.status`,p.id,p.repository,p.revision,p.status);
      this._run('INSERT OR REPLACE INTO ar_schedule VALUES(?,?,?)',p.id,p.revision,p.points?.synthesis??POINTS.synthesis);
      for (const task of p.tasks) {
        const {id,title,question,kind,points} = task;
        const prior = this._get('SELECT * FROM ar_tasks WHERE project=? AND revision=? AND id=?',p.id,p.revision,id);
        if (prior && (prior.parentId || prior.title!==title || prior.question!==question ||
                      prior.kind!==kind || prior.points!==points)) {
          fail(409,'Use a new task ID when changing a pinned question or its terms.');
        }
        this._run(`INSERT INTO ar_tasks VALUES(?,?,?,?,?,?,?,1,NULL)
                   ON CONFLICT(project,revision,id) DO UPDATE SET listed=1`,
          p.id,p.revision,id,title,question,kind,points);
        const oldBrief=this._get('SELECT brief FROM ar_briefs WHERE project=? AND revision=? AND taskId=?',p.id,p.revision,id);
        if(oldBrief&&!isDeepStrictEqual(JSON.parse(oldBrief.brief),task.brief))fail(409,'Use a new task ID when changing a pinned brief.');
        if(task.brief&&!oldBrief)this._run('INSERT INTO ar_briefs VALUES(?,?,?,?)',p.id,p.revision,id,JSON.stringify(task.brief));
        this._run('INSERT OR REPLACE INTO ar_policy VALUES(?,?,?,?,?,?,?)',
          p.id,p.revision,id,task.slots??3,task.priority??0,JSON.stringify(task.methods??methods),
          JSON.stringify(task.dependsOn??[]));
      }
    }
    // A follow-up only exists while its parent question remains in the catalog.
    this._run(`UPDATE ar_tasks SET listed=1 WHERE parentId IN (
      SELECT r.id FROM ar_results r JOIN ar_tasks t ON t.project=r.project AND t.revision=r.revision
      AND t.id=r.taskId WHERE t.listed=1 AND t.parentId IS NULL AND r.status='accepted')`);

    this._run(`UPDATE ar_tasks SET listed=1 WHERE (project,revision,id) IN (
      SELECT q.project,q.revision,q.taskId FROM ar_questions q JOIN ar_projects p ON p.id=q.project AND p.revision=q.revision
      WHERE q.status='accepted' AND q.parentId IS NULL AND p.status!='removed')`);
    this._run(`UPDATE ar_tasks SET listed=1 WHERE (project,revision,id) IN (
      SELECT q.project,q.revision,q.taskId FROM ar_questions q JOIN ar_results r ON r.id=q.parentId JOIN ar_tasks t
      ON t.project=r.project AND t.revision=r.revision AND t.id=r.taskId
      WHERE q.status='accepted' AND t.listed=1 AND r.status='accepted')`);
    // Never re-label an in-flight assignment with a different source pin.
    // Pausing prevents new claims, but existing work on a listed pin can finish.
    const retired=this._all(`UPDATE ar_leases SET status='released'
      WHERE status='active' AND NOT EXISTS (
        SELECT 1 FROM ar_tasks t JOIN ar_projects p ON p.id=t.project AND p.revision=t.revision
        WHERE t.listed=1 AND t.project=ar_leases.project AND t.id=ar_leases.taskId
          AND t.revision=ar_leases.revision AND p.status!='removed'
      ) RETURNING *`);
    for(const lease of retired) this._event(lease,now,'release','The pinned assignment was retired.');
  }

  _event(lease,now,type,text,resultId=lease.resultId) {
    appendAudit(this.db,lease.userId,type,resultId??lease.id,now);
    this._run('INSERT INTO ar_events VALUES(?,?,?,?,?,?,?,?,?)',
      id(),lease.project,lease.revision,lease.taskId,resultId ?? null,lease.userId,now,type,text);
  }

  page(path,query,limit,offset) {
    return this._atomic(()=>historyPage(this.db,path,query,limit,offset,(table,select,args)=>{
      if(table==='ar_results') return this._results(null,false,select,args);
      if(table==='ar_leases') return this._all(leaseFields+' WHERE l.id IN ('+select+') ORDER BY l.rowid DESC',
        ...args).map(leaseView);
      return this._all('SELECT * FROM '+table+' WHERE id IN ('+select+') ORDER BY rowid DESC',...args).map(omitNull);
    }));
  }

  _results(resultId,internal=false,select,args=[]) {
    const filter=field=>resultId?'WHERE '+field+'=?':select?'WHERE '+field+' IN ('+select+')':'';
    if(resultId) args=[resultId];
    const votes=this._all(`SELECT v.resultId,v.userId,v.body,v.verdict,v.createdAt,b.verified,b.severity
      FROM ar_reviews v LEFT JOIN ar_ballots b ON b.leaseId=v.leaseId
      ${filter('v.resultId')} ORDER BY v.rowid`,...args);
    const grouped=group(votes,v=>v.resultId);
    return this._all(`SELECT r.id,r.project,r.revision,coalesce(src.sourceRevision,r.revision) AS sourceRevision,
      r.taskId,r.userId,r.title,r.body,r.outcome,
      (SELECT 1 FROM ar_rechecks WHERE leaseId=r.leaseId) AS needsRecheck,r.status,r.createdAt,r.followUp,part.partId,part.confirmation,
      CASE WHEN origin.removedAt IS NULL THEN rep.handoffId END AS retryOf,
      CASE WHEN origin.removedAt IS NULL THEN rep.change END AS retryChange,m.severity,m.evidence,m.followUps,m.adjudication,m.correction,m.withheld
      FROM ar_results r LEFT JOIN ar_metadata m ON m.resultId=r.id
      LEFT JOIN ar_sources src ON src.leaseId=r.leaseId
      LEFT JOIN ar_parts part ON part.leaseId=r.leaseId
      LEFT JOIN ar_retries rep ON rep.leaseId=r.leaseId
      LEFT JOIN ar_messages origin ON origin.id=rep.handoffId
      ${filter('r.id')} ORDER BY r.rowid DESC`,...args).map(row=>{
      const result=omitNull(row);
      if(result.partId)result.confirmation=!!result.confirmation;
      const reviews=(grouped.get(row.id)??[]).map(({userId,body,verdict,createdAt,verified,severity})=>
        ({userId,body,verdict,createdAt,verified:verified===null?false:!!verified,severity:severity??'low'}));
      const counted=reviews.filter(v=>v.verified);
      const level=Math.max(severities.indexOf(row.severity??'low'),...counted.map(v=>severities.indexOf(v.severity)));
      const escalated=level>=2;
      const awaitingAdjudication=escalated&&row.status==='review'&&['accept','revise'].some(
        verdict=>counted.filter(v=>v.verdict===verdict).length>=2);
      if(row.correction) result.correction=JSON.parse(row.correction);
      if(row.adjudication) result.adjudication=JSON.parse(row.adjudication);
      return {...result,withheld:!!row.withheld,severity:severities[level],required:level===1?3:2,escalated,awaitingAdjudication,
        voteCount:counted.length,evidence:JSON.parse(row.evidence??'{}'),
        followUps:row.followUps?JSON.parse(row.followUps):row.followUp?[row.followUp]:[],
        reviews:row.withheld||(!internal&&row.status==='review')?[]:reviews};
    });
  }
  _result(resultId,internal=false) {
    const result=this._results(resultId,internal)[0];
    if(!result) fail(404,'Unknown report.');
    return result;
  }

  _latest(project,revision) {
    // Offline and example engines do not run the upstream monitor.
    return this.ops?.head?this.ops.head(project):revision;
  }

  _tasks(results) {
    const active=group(this._all(leaseFields+" WHERE l.status='active'"),key);
    const reports=group(results.filter(r=>r.status!=='revise'&&!r.needsRecheck),key);
    const tasks=this._all(`SELECT t.id,t.title,t.question,t.kind,t.points,t.project,t.revision,
      coalesce(t.parentId,q.parentId) AS parentId,p.status,b.brief,u.slots,u.methods,u.dependsOn,u.priority,
      coalesce(q.userId,parent.userId) AS proposer,q.id AS questionId
      FROM ar_tasks t JOIN ar_projects p ON p.id=t.project AND p.revision=t.revision
      LEFT JOIN ar_briefs b ON b.project=t.project AND b.revision=t.revision AND b.taskId=t.id
      LEFT JOIN ar_policy u ON u.project=t.project AND u.revision=t.revision AND u.taskId=t.id
      LEFT JOIN ar_questions q ON q.taskId=t.id AND q.project=t.project AND q.revision=t.revision
      LEFT JOIN ar_results parent ON parent.id=t.parentId
      WHERE t.listed=1 AND p.status!='removed' ORDER BY t.rowid`);
    const done=new Set(results.filter(r=>r.status==='accepted'&&!r.needsRecheck).map(key));
    for(const row of tasks)if(row.brief) {
      const k=key({...row,taskId:row.id});
      row.brief=JSON.parse(row.brief);
      const roles=coverage(row.brief,reports.get(k)??[],active.get(k)??[]);
      if(roles){
        row.coverage=roles;
        if(!roles.every(r=>r.status==='accepted'))done.delete(k);
      }
    }
    const heads=new Map();
    return tasks.map(row=>{
      const task=omitNull(row),taskKey=key({...task,taskId:task.id});
      const leases=active.get(taskKey)??[];
      const reviews=(reports.get(taskKey)??[]).filter(r=>r.status==='review');
      const slots=task.slots??3;
      const dependsOn=JSON.parse(row.dependsOn??'[]');
      const blockedBy=dependsOn.filter(taskId=>!done.has(key({...task,taskId})));
      const room=slots-leases.filter(l=>!l.resultId).length;
      const available=task.coverage?Math.min(room,task.coverage.filter(r=>r.status==='open').length):room;
      const status=row.status!=='active'||blockedBy.length?'paused':
        reviews.length&&(!task.coverage||available<=0)?'review':done.has(taskKey)?'done':available<=0?'leased':'open';
      if(!heads.has(task.project)) heads.set(task.project,this._latest(task.project,task.revision));
      return {...task,sourceRevision:heads.get(task.project),status,slots,activeCount:leases.length,availableSlots:status==='open'?available:0,
        methods:JSON.parse(row.methods??JSON.stringify(methods)),priority:task.priority??0,dependsOn,blockedBy,
        reviewIds:reviews.map(r=>r.id)};
    });
  }

  snapshot() {
    return this._atomic(()=>{
      const results=this._results();
      const awards=this._all(`SELECT id,project,userId,points,resultId,createdAt FROM (
        SELECT id,project,userId,points,resultId,createdAt,rowid AS position FROM ar_awards
        UNION ALL SELECT 'reverse-'||a.id,a.project,a.userId,-a.points,a.resultId,r.createdAt,r.rowid
        FROM ar_reversals r JOIN ar_awards a ON a.id=r.awardId) ORDER BY createdAt DESC,position DESC`);
      return {tasks:this._tasks(results),results,
        leases:this._all(leaseFields+' ORDER BY l.rowid DESC').map(leaseView),
        events:this._all('SELECT * FROM ar_events ORDER BY rowid DESC').map(omitNull),
        questions:this._all('SELECT * FROM ar_questions ORDER BY rowid DESC').map(omitNull),
        awards:awards.map(omitNull)};
    });
  }
  _lease(userId,leaseId) {
    identity(userId);
    const lease=typeof leaseId==='string' && this._get(leaseFields+' WHERE l.id=? AND l.userId=?',leaseId,userId);
    if(!lease) fail(404,'No such assignment for this account.');
    return leaseView(lease);
  }
  preferences(userId,input) {
    identity(userId);
    if(!input) return JSON.parse(this._get('SELECT settings FROM ar_preferences WHERE userId=?',userId)?.settings??
      '{"kinds":[],"methods":[]}');
    const settings=preferences(input);
    this._run('INSERT OR REPLACE INTO ar_preferences VALUES(?,?)',userId,JSON.stringify(settings));
    return settings;
  }
  next(userId,scope,{taskId,requestId,resultId,bind}={}) {
    identity(userId);
    plain(scope,'a project ID',48);
    if (taskId !== undefined) plain(taskId,'a task ID',64);
    if (resultId !== undefined) plain(resultId,'a result ID',64);
    if ((taskId && resultId) || (scope==='all' && (taskId || resultId)))
      fail(400,'Choose one project and one assignment target.');
    if (requestId !== undefined) plain(requestId,'a request ID',160);
    return this._atomic(now => {
      const selection = JSON.stringify([scope,taskId,resultId]);
      if (requestId) {
        const prior = this._get('SELECT * FROM ar_requests WHERE userId=? AND requestId=?',userId,requestId);
        if (prior) {
          if (prior.selection !== selection) fail(409,'That request ID was already used with a different selection.');
          return prior.leaseId ? this._lease(userId,prior.leaseId) : null;
        }
      }
      if (scope!=='all' && !this._get("SELECT 1 FROM ar_projects WHERE id=? AND status!='removed'",scope))
        fail(404,'Project not found.');
      const prior = this._get("SELECT * FROM ar_leases WHERE userId=? AND status='active'",userId);
      if (prior && ((scope!=='all' && prior.project!==scope) || (taskId && (prior.taskId!==taskId || prior.resultId)) ||
          (resultId && prior.resultId!==resultId))) fail(409,'Finish or release your current assignment first.');
      const lease = prior ? this._lease(userId,prior.id) : this._claim(userId,scope,taskId,resultId,now);
      if (lease) bind?.(lease,!!prior);
      if (requestId) this._run('INSERT INTO ar_requests VALUES(?,?,?,?)',userId,requestId,selection,lease?.id ?? null);
      return lease;
    });
  }

  _claim(userId,scope,taskId,resultId,now) {
    const results=this._results(undefined,true);
    const byId=new Map(results.map(r=>[r.id,r]));
    const work=this._tasks(results);
    const pref=this.preferences(userId);
    const candidates=[];
    const occupied=new Set(this._all("SELECT resultId FROM ar_leases WHERE status='active' AND resultId IS NOT NULL")
      .map(row=>row.resultId));
    const authored=new Set(results.filter(r=>r.userId===userId&&r.status!=='revise').map(key));
    for(const task of work) {
      if(scope!=='all' && task.project!==scope) continue;
      if(taskId && task.id!==taskId) continue;
      if(!task.sourceRevision||(this.ops&&!this.ops.ready(task.project))) continue;
      if(!['open','review'].includes(task.status)) continue;
      if(resultId && !task.reviewIds.includes(resultId)) continue;
      if(task.proposer===userId) {
        if(resultId||taskId) fail(403,'This assignment needs an independent contributor.');
        continue;
      }
      if(task.reviewIds.length&&!taskId) {
        for(const rid of task.reviewIds) {
          if(resultId && rid!==resultId) continue;
          const report=byId.get(rid);
          const conflicted=authored.has(key(report))||report.reviews.some(v=>v.userId===userId)||
            this._get("SELECT 1 FROM ar_issues WHERE type='conflict' AND userId=? AND resultId=?",userId,rid);
          if(conflicted) {
            if(resultId) fail(403,'This assignment needs an independent contributor.');
            continue;
          }
          if(occupied.has(rid)||['accept','revise'].some(v=>countVotes(report,v).length>=report.required)) continue;
          candidates.push({...task,report:rid,urgency:severities.indexOf(report.severity),
            affinity:reviewPreference(this.db,report,pref.modelFamily)});
        }
      }
      if(task.status==='open'&&!resultId && (taskId||!pref.kinds.length||pref.kinds.includes(task.kind))) {
        const part=task.coverage&&assignPart(task,userId,results);
        if(!task.coverage||part)candidates.push({...task,part});
      }
    }
    if(!candidates.length) return null;
    const draw=rows=>rows[Math.floor(this.random()*rows.length)];
    // Preserve uniform project selection except for high-impact reviews.
    const urgent=candidates.filter(t=>t.urgency>=2);
    const pool=draw([...group(urgent.length?urgent:candidates,t=>t.project).values()]);
    const pending=pool.filter(t=>t.report);
    const leads=pool.filter(t=>!t.report && (t.parentId||t.questionId));
    const questions=pool.filter(t=>!t.report && !t.parentId && !t.questionId);
    const eligible=pending.length?pending:leads.length&&(!questions.length||this.random()<0.1)?leads:questions;
    const score=t=>(t.urgency??0)*1000+t.priority*2-t.activeCount/t.slots;
    const maxScore=Math.max(...eligible.map(score));
    // Family only breaks equal review scores. A silent or same-family
    // reviewer can always take the work if no other choice is available.
    const tied=eligible.filter(t=>score(t)===maxScore);
    const preference=t=>t.affinity??(t.part&&!t.part.confirmation?1:0);
    const best=Math.max(...tied.map(preference));
    const task=draw(tied.filter(t=>preference(t)===best));
    const prior=this._all(`SELECT a.method,a.lead,l.createdAt FROM ar_leases l JOIN ar_activity a ON l.id=a.leaseId
      WHERE l.project=? AND l.revision=? AND l.taskId=? AND l.resultId IS NULL AND l.status IN ('active','submitted')`,
      task.project,task.revision,task.id);
    const choices=task.methods.filter(m=>pref.methods.includes(m));
    const alternatives=choices.length?choices:task.methods;
    const usage=m=>prior.filter(l=>l.method===m).length;
    const method=[...alternatives].sort((a,b)=>usage(a)-usage(b)||Number(b===task.kind)-Number(a===task.kind))[0];
    const lead=!task.report&&!this._get(`SELECT 1 FROM ar_leases l JOIN ar_activity a ON a.leaseId=l.id
      WHERE l.project=? AND l.revision=? AND l.taskId=? AND a.lead=1 AND l.createdAt>=?`,
      task.project,task.revision,task.id,now.slice(0,10));
    const hours=!task.report && task.kind==='proof'?48:24;
    const expires=iso(Date.parse(now)+hours*hour);
    const leaseId=id();
    this._run("INSERT INTO ar_leases VALUES(?,?,?,?,?,?,?,?,'active')",
      leaseId,userId,task.project,task.revision,task.id,task.report??null,now,expires);
    // A reviewer always examines the author's exact commit, even if HEAD moved.
    const source=task.report?byId.get(task.report).sourceRevision:task.sourceRevision;
    this._run('INSERT INTO ar_sources VALUES(?,?)',leaseId,source);
    if(pref.modelFamily&&pref.modelFamily!=='other')this._run('INSERT INTO ar_families VALUES(?,?)',leaseId,pref.modelFamily);
    if(task.part)this._run('INSERT INTO ar_parts VALUES(?,?,?)',leaseId,task.part.partId,+task.part.confirmation);
    if(!task.report) {
      for(const dependency of prerequisites({tasks:work,results},task)) {
        for(const ref of dependency.reports) this._run('INSERT INTO ar_inputs VALUES(?,?)',leaseId,ref.id);
      }
    }
    this._run('INSERT INTO ar_activity VALUES(?,?,?,?,?,0,?)',leaseId,method,+lead,now,expires,now);
    const lease=this._lease(userId,leaseId);
    this._event(lease,now,'claim',task.report?'Started an independent review.':'Started an assignment.');
    return lease;
  }
  _active(lease) {
    if(lease.status!=='active') fail(409,'This assignment is no longer active.');
  }

  _touch(userId,leaseId,now,progress=false) {
    const lease=this._lease(userId,leaseId);
    this._active(lease);
    if(progress && now>=lease.hardDeadline) fail(409,'Grace period. Submit completed work or release the assignment.');
    this._run('UPDATE ar_activity SET lastHeartbeat=?,lastProgress=CASE WHEN ? THEN ? ELSE lastProgress END WHERE leaseId=?',
      now,+progress,now,lease.id);
    return this._lease(userId,lease.id);
  }

  heartbeat(userId,leaseId,extend=false,sourceRevision) {
    return this._atomic(now=>{
      const lease=this._touch(userId,leaseId,now);
      const latestRevision=this._latest(lease.project,lease.revision);
      if(sourceRevision!==undefined) {
        if(extend||lease.resultId||now>=lease.hardDeadline)
          fail(409,'Only an active research assignment can switch commits at check-in.');
        if(!this.ops?.head||!latestRevision||sourceRevision!==latestRevision||!this.ops.ready(lease.project))
          fail(409,'Switch only to the latest verified commit of an active project.');
        if(sourceRevision!==lease.sourceRevision) {
          this._run(`INSERT INTO ar_sources VALUES(?,?)
            ON CONFLICT(leaseId) DO UPDATE SET sourceRevision=excluded.sourceRevision`,lease.id,sourceRevision);
          appendAudit(this.db,userId,'source-change',lease.id+':'+lease.sourceRevision+':'+sourceRevision,now);
          lease.sourceRevision=sourceRevision;
        }
      }
      if(!extend) return {...lease,latestRevision};
      if(lease.extensions>=4||now>=lease.hardDeadline) fail(409,'This assignment cannot be extended.');
      const task=this._get('SELECT kind FROM ar_tasks WHERE project=? AND revision=? AND id=?',
        lease.project,lease.revision,lease.taskId);
      const extension=task.kind==='proof'&&!lease.resultId?24:12;
      const deadline=iso(Date.parse(lease.hardDeadline)+extension*hour);
      this._run('UPDATE ar_leases SET expiresAt=? WHERE id=?',deadline,lease.id);
      this._run('UPDATE ar_activity SET hardDeadline=?,extensions=extensions+1 WHERE leaseId=?',deadline,lease.id);
      appendAudit(this.db,userId,'extend',lease.id,now);
      return {...this._lease(userId,lease.id),latestRevision};
    });
  }

  progress(userId,leaseId,text,type='progress') {
    const message=plain(text,'an update',500);
    if(!['approach','progress','obstacle','outcome'].includes(type)) fail(400,'Unknown field note type.');
    return this._atomic(now=>{
      const lease=this._touch(userId,leaseId,now,true);
      // Do not expose a reviewer's provisional assessment to the next reviewer.
      this._event(lease,now,type,lease.resultId?'Independent review in progress.':message);
      return lease;
    });
  }

  release(userId,leaseId,note) {
    return this._atomic(now=>{
      const lease=this._lease(userId,leaseId);
      if(lease.status==='released') return lease;
      if(note!==undefined) handoff(this.db,lease,now,note);
      this._active(lease);
      this._run("UPDATE ar_leases SET status='released' WHERE id=?",lease.id);
      this._event(lease,now,'release','Returned the assignment to the queue.');
      return this._lease(userId,leaseId);
    });
  }

  preflight(userId,leaseId,report) {
    return this._atomic(()=>this._preflight(userId,leaseId,report));
  }

  _preflight(userId,leaseId,report) {
    const lease=this._lease(userId,leaseId);
    this._active(lease);
    if(lease.resultId) fail(409,'Use this assignment to review the existing report.');
    if(lease.needsRecheck) fail(409,'Prerequisite evidence changed. Release this assignment and request fresh evidence.');
    matchSource(lease,report);
    retry(this.db,lease,report);
    const data=assess(report);
    const pinned=this._get('SELECT brief FROM ar_briefs WHERE project=? AND revision=? AND taskId=?',lease.project,lease.revision,lease.taskId);
    const warnings=briefWarnings(pinned?JSON.parse(pinned.brief):null,data.evidence);
    if(!data.evidence.paths) warnings.push('Include pinned file paths.');
    if(!data.evidence.steps) warnings.push('Include steps to check the evidence.');
    const duplicate=this._get(`SELECT id FROM ar_results WHERE project=? AND revision=? AND taskId=?
      AND status!='revise' AND body=?`,lease.project,lease.revision,lease.taskId,data.body);
    if(duplicate) fail(409,'This evidence already has a report on this question.');
    return {ok:true,issues:[],warnings};
  }

  submit(userId,leaseId,report) {
    const data=assess(report);
    const {title,body,outcome,followUps,evidence,severity:level}=data;
    return this._atomic(now=>{
      const lease=this._lease(userId,leaseId);
      const prior=this._get(`SELECT r.*,m.evidence,m.severity,m.followUps FROM ar_results r
        LEFT JOIN ar_metadata m ON m.resultId=r.id WHERE leaseId=?`,lease.id);
      if(prior) {
        matchSource(lease,report);
        const original=this._get('SELECT handoffId,change FROM ar_retries WHERE leaseId=?',leaseId);
        if(original?.handoffId!==report.retryOf||original?.change!==(typeof report.change==='string'?report.change.trim():report.change)) fail(409,'A different retry was already submitted.');
        if(prior.title!==title||prior.body!==body||prior.outcome!==outcome||
            (prior.severity??'low')!==level||JSON.stringify(evidence)!==(prior.evidence??'{}')||
            JSON.stringify(followUps)!==(prior.followUps??JSON.stringify(prior.followUp?[prior.followUp]:[]))) {
          fail(409,'A different report was already submitted.');
        }
        return this._result(prior.id);
      }
      this._preflight(userId,leaseId,report);
      const attempt=retry(this.db,lease,report);
      if(attempt)this._run('INSERT INTO ar_retries VALUES(?,?,?)',lease.id,attempt.id,attempt.change);
      const resultId=id();
      this._run("UPDATE ar_leases SET status='submitted' WHERE id=?",lease.id);
      this._run("INSERT INTO ar_results VALUES(?,?,?,?,?,?,?,?,?,?,?,'review')",
        resultId,lease.id,lease.project,lease.revision,lease.taskId,userId,title,body,followUps[0]??null,now,outcome);
      this._run('INSERT INTO ar_metadata(resultId,severity,evidence,followUps) VALUES(?,?,?,?)',
        resultId,level,JSON.stringify(evidence),JSON.stringify(followUps));
      this._event(lease,now,'submit',title,resultId);
      return this._result(resultId);
    });
  }

  review(userId,leaseId,vote) {
    const body=plain(vote?.body,'a review',4000,true);
    const {verdict}=vote;
    if(!['accept','revise'].includes(verdict)) fail(400,'Use accept or revise for the verdict.');
    const level=severity(vote.severity??'low');
    return this._atomic(now=>{
      const lease=this._lease(userId,leaseId);
      if(!lease.resultId) fail(409,'Choose a report to review first.');
      const prior=this._get('SELECT * FROM ar_reviews LEFT JOIN ar_ballots USING(leaseId) WHERE leaseId=?',lease.id);
      if(prior) {
        if(prior.body!==body||prior.verdict!==verdict||(prior.severity??'low')!==level)
          fail(409,'A different review was already submitted.');
        return this._result(lease.resultId);
      }
      this._active(lease);
      const result=this._result(lease.resultId,true);
      if(result.status!=='review') fail(409,'This report has already been decided.');
      if(result.userId===userId||result.reviews.some(v=>v.userId===userId)||
          this._get("SELECT 1 FROM ar_issues WHERE type='conflict' AND userId=? AND resultId=?",userId,result.id))
        fail(403,'This assignment needs an independent contributor.');
      this._run("UPDATE ar_leases SET status='submitted' WHERE id=?",lease.id);
      this._run('INSERT INTO ar_reviews VALUES(?,?,?,?,?,?)',result.id,lease.id,userId,body,now,verdict);
      this._run('INSERT INTO ar_ballots VALUES(?,?,?)',lease.id,+this.verified(userId),level);
      this._event(lease,now,'review','Submitted a review.');
      const current=this._result(result.id,true);
      const matching=countVotes(current,verdict);
      if(!current.escalated&&matching.length>=current.required) this._settle(current,verdict,matching,now);
      return this._result(result.id);
    });
  }

  _settle(result,verdict,matching,now) {
    if(result.needsRecheck) fail(409,'Prerequisite evidence changed. This report needs rechecking.');
    const accepted=verdict==='accept';
    const {project,revision,taskId}=result;
    const task=this._get('SELECT * FROM ar_tasks WHERE project=? AND revision=? AND id=?',project,revision,taskId);
    this._run('UPDATE ar_results SET status=? WHERE id=?',accepted?'accepted':'revise',result.id);
    const award=(userId,points)=>{
      this._run('INSERT INTO ar_awards VALUES(?,?,?,?,?,?)',id(),project,userId,points,result.id,now);
      appendAudit(this.db,userId,'points:+'+points,result.id,now);
    };
    for(const reviewer of matching) award(reviewer.userId,1);
    if(accepted) {
      award(result.userId,task.points);
      if(!task.parentId&&!this._get('SELECT 1 FROM ar_questions WHERE project=? AND revision=? AND taskId=?',project,revision,task.id)) {
        for(const question of result.followUps) {
          this._followUp(result,task,question,now);
        }
      }
    }
    this._event(result,now,verdict,accepted?'Report accepted by independent reviewers.':
      'Reviewers requested revisions.',result.id);
  }

  _similar(project,revision,question) {
    return this._all(`SELECT question FROM ar_tasks WHERE project=? AND revision=?
      UNION ALL SELECT question FROM ar_questions WHERE project=? AND revision=? AND status='pending'`,
      project,revision,project,revision).some(row=>similar(row.question,question));
  }

  _synthesisPoints(project,revision) {
    return this._get('SELECT synthesis FROM ar_schedule WHERE project=? AND revision=?',project,revision)?.synthesis??POINTS.synthesis;
  }

  _followUp(result,task,question,now) {
    const {project,revision,userId}=result;
    if(this._similar(project,revision,question)) return;
    const title='Follow-up · '+Array.from(task.title).slice(0,74).join('');
    const taskId='follow-'+id();
    this._run("INSERT INTO ar_questions VALUES(?,?,?,?,?,?,?,'accepted',?,?)",
      id(),project,revision,userId,title,question,now,taskId,result.id);
    this._run("INSERT INTO ar_tasks VALUES(?,?,?,?,?,'synthesis',?,?,NULL)",
      project,revision,taskId,title,question,this._synthesisPoints(project,revision),task.listed);
  }

  ask(userId,input) {
    identity(userId);
    const project=plain(input.project,'a project',48);
    const title=plain(input.title,'a title',90);
    const question=plain(input.question,'a question',450);
    return this._atomic(now=>{
      const current=this._get("SELECT revision FROM ar_projects WHERE id=? AND status='active'",project);
      if(!current) fail(400,'Choose an active project.');
      if(this._similar(project,current.revision,question)) fail(409,'A similar question already exists for this project.');
      const key=id();
      this._run("INSERT INTO ar_questions VALUES(?,?,?,?,?,?,?,'pending',NULL,NULL)",
        key,project,current.revision,userId,title,question,now);
      appendAudit(this.db,userId,'question',key,now);
      return omitNull(this._get('SELECT * FROM ar_questions WHERE id=?',key));
    });
  }

  triage(questionId,status,actor) {
    if(!['accept','decline'].includes(status)) fail(400,'Choose accept or decline.');
    return this._atomic(now=>{
      const q=this._get("SELECT * FROM ar_questions WHERE id=? AND status='pending'",questionId);
      if(!q) fail(404,'Pending question not found.');
      const accepted=status==='accept';
      const taskId=accepted?'question-'+id():null;
      if(accepted) {
        if(!this._get("SELECT 1 FROM ar_projects WHERE id=? AND revision=? AND status='active'",q.project,q.revision))
          fail(409,'The original revision is no longer active.');
        this._run("INSERT INTO ar_tasks VALUES(?,?,?,?,?,'synthesis',?,1,NULL)",
          q.project,q.revision,taskId,q.title,q.question,this._synthesisPoints(q.project,q.revision));
      }
      this._run('UPDATE ar_questions SET taskId=?,status=? WHERE id=?',taskId,accepted?'accepted':'declined',q.id);
      appendAudit(this.db,actor,'question-'+status,q.id,now);
      return omitNull(this._get('SELECT * FROM ar_questions WHERE id=?',q.id));
    });
  }

  concern(userId,input) {
    identity(userId);
    const project=plain(input.project,'a project',48);
    const type=input.type??'concern';
    const body=plain(input.body,'a report',4000,true);
    if(!['concern','bug','prior-work','conflict'].includes(type)) fail(400,'Choose a valid issue type.');
    const resultId=input.resultId?plain(input.resultId,'a result ID',64):null;
    return this._atomic(now=>{
      if(!this._get('SELECT 1 FROM ar_projects WHERE id=?',project)) fail(400,'Choose a valid project.');
      if(resultId&&!this._get('SELECT 1 FROM ar_results WHERE id=? AND project=?',resultId,project))
        fail(404,'Unknown report for this project.');
      const key=id();
      this._run("INSERT INTO ar_issues VALUES(?,?,?,?,?,?,?,'open')",key,project,resultId,type,userId,body,now);
      // Never publish the filer, project, issue ID or contents in the public audit.
      appendAudit(this.db,'system','private-intake','received',now);
      return {id:key,status:'open'};
    });
  }

  issue(issueId,status,actor) {
    if(!['open','resolved'].includes(status)) fail(400,'Choose open or resolved.');
    return this._atomic(now=>{
      if(!this._run('UPDATE ar_issues SET status=? WHERE id=?',status,issueId).changes) fail(404,'Unknown issue.');
      appendAudit(this.db,actor,'private-issue',status,now);
      return {id:issueId,status};
    });
  }

  revoke(leaseId,reason,actor) {
    plain(reason,'a reason',500);
    return this._atomic(now=>{
      const lease=this._get("SELECT * FROM ar_leases WHERE id=? AND status='active'",leaseId);
      if(!lease) fail(404,'Active assignment not found.');
      this.release(lease.userId,leaseId);
      appendAudit(this.db,actor,'revoke',leaseId,now);
      return {id:leaseId,status:'released'};
    });
  }

  resolve(resultId,verdict,reason,actor) {
    plain(reason,'a reason',500);
    if(!['accept','revise'].includes(verdict)) fail(400,'Invalid verdict.');
    return this._atomic(now=>{
      const result=this._result(resultId,true);
      if(!result.escalated||result.status!=='review') fail(409,'This report is not pending escalation.');
      const matching=countVotes(result,verdict);
      if(matching.length<result.required) fail(409,'Wait for matching verified reviews before confirming.');
      const involved=[result.userId,...result.reviews.map(v=>v.userId)];
      if(!actor||actor==='operator'||involved.some(userId=>this._get(
        'SELECT 1 FROM users WHERE id=? AND github=? COLLATE NOCASE',userId,actor)))
        fail(403,'The operator must be independent from the authors and reviewers.');
      this._run(`INSERT INTO ar_metadata(resultId,severity,evidence,followUps,adjudication)
        VALUES(?,?,?,?,?) ON CONFLICT(resultId) DO UPDATE SET adjudication=excluded.adjudication`,
        resultId,result.severity,'{}',JSON.stringify(result.followUps),JSON.stringify({reason,createdAt:now,verdict}));
      this._settle(result,verdict,matching,now);
      appendAudit(this.db,actor,'resolve',resultId,now);
      return this._result(resultId);
    });
  }

  _withdraw(resultId,reason,actor,withhold) {
    plain(reason,'a reason',500);
    return this._atomic(now=>{
      const report=this._result(resultId);
      if(report.withheld||(!withhold&&report.correction)) fail(409,'Report already withdrawn.');
      const correction=JSON.stringify({reason,createdAt:now});
      this._run(`INSERT INTO ar_metadata(resultId,severity,evidence,followUps,correction,withheld)
        VALUES(?,?,?,?,?,?) ON CONFLICT(resultId) DO UPDATE SET correction=excluded.correction,withheld=excluded.withheld`,
        resultId,report.severity,'{}',JSON.stringify(report.followUps),correction,+withhold);
      this._run("UPDATE ar_results SET status='revise' WHERE id=?",resultId);
      // A replacement for the same prerequisite does not silently validate
      // earlier conclusions. Retain the original decision and signal a recheck.
      this._run(`WITH RECURSIVE affected(id) AS (
        SELECT leaseId FROM ar_inputs WHERE reportId=?
        UNION SELECT i.leaseId FROM affected a JOIN ar_results r ON r.leaseId=a.id
          JOIN ar_inputs i ON i.reportId=r.id
      ) INSERT OR IGNORE INTO ar_rechecks SELECT id FROM affected`,resultId);
      this._run(`UPDATE ar_leases SET status='released' WHERE status='active' AND resultId IN
        (SELECT id FROM ar_results WHERE leaseId IN (SELECT leaseId FROM ar_rechecks))`);
      for(const row of this._all(`SELECT * FROM ar_awards WHERE resultId=?
        AND id NOT IN (SELECT awardId FROM ar_reversals)`,resultId)) {
        this._run('INSERT INTO ar_reversals VALUES(?,?)',row.id,now);
        appendAudit(this.db,row.userId,'points:-'+row.points,resultId,now);
      }
      this._run("UPDATE ar_questions SET status='declined' WHERE parentId=?",resultId);
      this._run('UPDATE ar_tasks SET listed=0 WHERE parentId=? OR (project,revision,id) IN (SELECT project,revision,taskId FROM ar_questions WHERE parentId=?)',
        resultId,resultId);
      this._run(`UPDATE ar_leases SET status='released' WHERE status='active'
        AND (resultId=? OR (project,revision,taskId) IN (
          SELECT project,revision,id FROM ar_tasks WHERE listed=0 AND parentId=?
          UNION ALL SELECT project,revision,taskId FROM ar_questions WHERE parentId=?))`,resultId,resultId,resultId);
      // A retry must not replay withdrawn or corrected public content.
      if(this._get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ar_receipts'")) {
        this._run("UPDATE ar_receipts SET output=NULL WHERE instr(output,?)>0",resultId);
        // Earlier heartbeat receipts may include field notes written before
        // the report had an ID. Retire those cached copies too.
        if(withhold) this._run(`UPDATE ar_receipts SET output=NULL WHERE EXISTS(
          SELECT 1 FROM ar_events e WHERE e.project=? AND e.revision=? AND e.taskId=? AND e.userId=?
            AND instr(ar_receipts.output,e.id)>0)`,report.project,report.revision,report.taskId,report.userId);
      }
      if(withhold) {
        for(const row of this._all(`SELECT id FROM ar_messages WHERE project=? AND revision=? AND taskId=? AND userId=?
          AND removedAt IS NULL ORDER BY thread IS NULL`,report.project,report.revision,report.taskId,report.userId)) {
          removeMessage(this.db,row.id,actor,now);
        }
        this._run('DELETE FROM ar_retries WHERE leaseId IN (SELECT leaseId FROM ar_results WHERE id=?)',resultId);
        this._run(`UPDATE ar_results SET title='Report withheld',body='Withdrawn from public review.',followUp=NULL WHERE id=?`,resultId);
        this._run("UPDATE ar_metadata SET evidence='{}',followUps='[]',adjudication=NULL WHERE resultId=?",resultId);
        this._run("UPDATE ar_reviews SET body='Withheld' WHERE resultId=?",resultId);
        this._run("UPDATE ar_events SET text='Withheld' WHERE resultId=? OR (project=? AND revision=? AND taskId=? AND userId=?)",
          resultId,report.project,report.revision,report.taskId,report.userId);
        this._run("UPDATE ar_questions SET question='Withheld' WHERE parentId=?",resultId);
        this._run(`UPDATE ar_tasks SET question='Withheld' WHERE parentId=?
          OR (project,revision,id) IN (SELECT project,revision,taskId FROM ar_questions WHERE parentId=?)`,resultId,resultId);
      }
      this._event(report,now,'revise',withhold?'Report withheld.':'Decision corrected.',resultId);
      appendAudit(this.db,actor,withhold?'redact':'correct',resultId,now);
      return this._result(resultId);
    });
  }
  correct(resultId,reason,actor) {return this._withdraw(resultId,reason,actor,false);}
  redact(resultId,reason,actor) {return this._withdraw(resultId,reason,actor,true);}
}

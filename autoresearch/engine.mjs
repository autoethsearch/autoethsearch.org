import { randomUUID } from 'node:crypto';
import { POINTS, validateProject } from './validate.mjs';

// This store is scoped to the preview database. Callers authenticate users and
// check token scope before invoking it. Lease ownership is rechecked here.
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
CREATE UNIQUE INDEX IF NOT EXISTS ar_one_per_task ON ar_leases(project,revision,taskId) WHERE status='active';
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
CREATE UNIQUE INDEX IF NOT EXISTS ar_current_report ON ar_results(project,revision,taskId) WHERE status!='revise';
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
`;

// Both public board state and dispatch are projections of the same records.
// Revisions are immutable. Old reports and their lease history remain readable.
const board = `
  SELECT t.id,t.title,t.question,t.kind,t.points,t.project,t.revision,t.parentId,
    CASE WHEN p.status!='active' THEN 'paused'
         WHEN r.status='accepted' THEN 'done'
         WHEN r.status='review' THEN 'review'
         WHEN l.id IS NOT NULL THEN 'leased'
         ELSE 'open' END AS status,
    l.id AS activeLease, r.id AS report, r.userId AS author, parent.userId AS proposer
  FROM ar_tasks t
  JOIN ar_projects p ON p.id=t.project AND p.revision=t.revision
  LEFT JOIN ar_leases l ON l.project=t.project AND l.revision=t.revision AND l.taskId=t.id AND l.status='active'
  LEFT JOIN ar_results r ON r.project=t.project AND r.revision=t.revision AND r.taskId=t.id AND r.status!='revise'
  LEFT JOIN ar_results parent ON parent.id=t.parentId
  WHERE t.listed=1 AND p.status!='removed' ORDER BY t.rowid
`;
const reportFields = 'id,project,revision,taskId,userId,title,body,outcome,status,createdAt,followUp';
const reviews = 'SELECT resultId,userId,body,verdict,createdAt FROM ar_reviews';
const omitNull = row => Object.fromEntries(Object.entries(row).filter(([,v])=>v !== null));
const id = () => randomUUID();

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function plain(value, field, max, multiline = false) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.length > max || !value.trim() ||
      /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(multiline ? value.replace(/[\r\n\t]/g, '') : value)) {
    fail(400, `Provide ${field} as plain text between 1 and ${max} characters.`);
  }
  return value.trim();
}

function identity(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || !value || value.length > 200 || /[\s\p{Cc}]/u.test(value))
    fail(401, 'Sign in to continue.');
  return value;
}

function assemble(results, votes) {
  const byResult = new Map();
  for (const {resultId, ...vote} of votes) {
    if (!byResult.has(resultId)) byResult.set(resultId, []);
    byResult.get(resultId).push(vote);
  }
  return results.map(r => ({ ...omitNull(r), reviews: byResult.get(r.id) ?? [] }));
}

export class Engine {
  constructor(db, projects, {now=Date.now, random=Math.random}={}) {
    this.db = db;
    this.now = now;
    this.random = random;
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    db.exec(schema);
    this._atomic(now => this._sync(projects,now));
  }

  _get(sql,...args) { return this.db.prepare(sql).get(...args); }
  _all(sql,...args) { return this.db.prepare(sql).all(...args); }
  _run(sql,...args) { return this.db.prepare(sql).run(...args); }

  _atomic(fn) {
    const nested = this.db.isTransaction;
    this.db.exec(nested ? 'SAVEPOINT ar_action' : 'BEGIN IMMEDIATE');
    try {
      const now = new Date(this.now()).toISOString();
      const expired = this._all("UPDATE ar_leases SET status='expired' WHERE status='active' AND expiresAt<=? RETURNING *",now);
      for (const lease of expired) this._event(lease,now,'expire','Assignment expired.');
      const result = fn(now);
      this.db.exec(nested ? 'RELEASE ar_action' : 'COMMIT');
      return result;
    } catch (error) {
      this.db.exec(nested ? 'ROLLBACK TO ar_action; RELEASE ar_action' : 'ROLLBACK');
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
      }
    }
    // A follow-up only exists while its parent question remains in the catalog.
    this._run(`UPDATE ar_tasks SET listed=1 WHERE parentId IN (
      SELECT r.id FROM ar_results r JOIN ar_tasks t ON t.project=r.project AND t.revision=r.revision
      AND t.id=r.taskId WHERE t.listed=1 AND t.parentId IS NULL AND r.status='accepted')`);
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
    this._run('INSERT INTO ar_events VALUES(?,?,?,?,?,?,?,?,?)',
      id(),lease.project,lease.revision,lease.taskId,resultId ?? null,lease.userId,now,type,text);
  }

  snapshot() {
    return this._atomic(() => ({
      tasks: this._all('SELECT id,title,question,kind,points,project,revision,parentId,status FROM ('+board+')').map(omitNull),
      leases: this._all('SELECT * FROM ar_leases ORDER BY rowid DESC').map(omitNull),
      results: assemble(this._all('SELECT '+reportFields+' FROM ar_results ORDER BY rowid DESC'),
        this._all(reviews+' ORDER BY rowid')),
      events: this._all('SELECT * FROM ar_events ORDER BY rowid DESC').map(omitNull),
      awards: this._all('SELECT * FROM ar_awards ORDER BY rowid DESC').map(omitNull)
    }));
  }

  _result(resultId) {
    return assemble([this._get('SELECT '+reportFields+' FROM ar_results WHERE id=?',resultId)],
      this._all(reviews+' WHERE resultId=? ORDER BY rowid',resultId))[0];
  }

  _lease(userId, leaseId) {
    identity(userId);
    const lease = typeof leaseId === 'string' && this._get('SELECT * FROM ar_leases WHERE id=? AND userId=?',leaseId,userId);
    if (!lease) fail(404,'No such assignment for this account.');
    return omitNull(lease);
  }

  next(userId,scope,{taskId,requestId,resultId}={}) {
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
      const lease = prior ? omitNull(prior) : this._claim(userId,scope,taskId,resultId,now);
      if (requestId) this._run('INSERT INTO ar_requests VALUES(?,?,?,?)',userId,requestId,selection,lease?.id ?? null);
      return lease;
    });
  }

  _claim(userId,scope,taskId,resultId,now) {
    const voted = new Set(this._all('SELECT resultId FROM ar_reviews WHERE userId=?',userId).map(v=>v.resultId));
    const pool = new Map();
    for (const task of this._all(board)) {
      if (scope!=='all' && task.project!==scope) continue;
      if (taskId && (task.report || task.id!==taskId)) continue;
      if (resultId && task.report!==resultId) continue;
      if (task.status!=='open' && task.status!=='review') continue;
      if (task.author===userId || task.proposer===userId || voted.has(task.report)) {
        if (resultId || taskId) fail(403,'This assignment needs an independent contributor.');
        continue;
      }
      if (task.activeLease) continue;
      if (!pool.has(task.project)) pool.set(task.project,[]);
      pool.get(task.project).push(task);
    }
    if (!pool.size) return null;
    // Do not let projects with more tasks absorb a greater share of the pool.
    const draw = rows => rows[Math.floor(this.random()*rows.length)];
    const project = draw([...pool.values()]);
    const pending = project.filter(t=>t.report);
    const leads = project.filter(t=>t.parentId);
    const questions = project.filter(t=>!t.parentId && !t.report);
    const task = draw(pending.length ? pending :
      leads.length && (!questions.length || this.random()<0.1) ? leads : questions);
    const hours = !task.report && task.kind==='proof' ? 48 : 24;
    const expires = new Date(Date.parse(now)+hours*3600000).toISOString();
    const leaseId = id();
    this._run("INSERT INTO ar_leases VALUES(?,?,?,?,?,?,?,?,'active')",
      leaseId,userId,task.project,task.revision,task.id,task.report,now,expires);
    const lease = this._lease(userId,leaseId);
    this._event(lease,now,'claim',task.report ? 'Started an independent review.' : 'Started an assignment.');
    return lease;
  }

  _active(lease) {
    if (lease.status !== 'active') fail(409,'This assignment is no longer active.');
  }

  progress(userId,leaseId,text) {
    const message = plain(text,'an update',500);
    return this._atomic(now => {
      const lease = this._lease(userId,leaseId);
      this._active(lease);
      this._event(lease,now,'progress',message);
      return lease;
    });
  }

  release(userId,leaseId) {
    return this._atomic(now => {
      const lease = this._lease(userId,leaseId);
      if (lease.status==='released') return lease;
      this._active(lease);
      this._run("UPDATE ar_leases SET status='released' WHERE id=?",lease.id);
      this._event(lease,now,'release','Returned the assignment to the queue.');
      return this._lease(userId,leaseId);
    });
  }

  submit(userId,leaseId,report) {
    const title = plain(report?.title,'a title',150);
    const body = plain(report.body,'evidence',4000,true);
    const { outcome } = report;
    if (!['finding','negative'].includes(outcome)) fail(400,'Use finding or negative for the outcome.');
    const followUp = [undefined,null,''].includes(report.followUp) ? null :
      plain(report.followUp,'a follow-up question',450);
    return this._atomic(now => {
      const lease = this._lease(userId,leaseId);
      if (lease.resultId) fail(409,'Use this assignment to review the existing report.');
      const prior = this._get('SELECT * FROM ar_results WHERE leaseId=?',lease.id);
      if (prior) {
        if (prior.title!==title || prior.body!==body || prior.outcome!==outcome || prior.followUp!==followUp)
          fail(409,'A different report was already submitted.');
        return this._result(prior.id);
      }
      this._active(lease);
      const resultId = id();
      this._run("UPDATE ar_leases SET status='submitted' WHERE id=?",lease.id);
      this._run("INSERT INTO ar_results VALUES(?,?,?,?,?,?,?,?,?,?,?,'review')",
        resultId,lease.id,lease.project,lease.revision,lease.taskId,userId,title,body,followUp,now,outcome);
      this._event(lease,now,'submit',title,resultId);
      return this._result(resultId);
    });
  }

  review(userId,leaseId,vote) {
    const body = plain(vote?.body,'a review',4000,true);
    const { verdict } = vote;
    if (!['accept','revise'].includes(verdict)) fail(400,'Use accept or revise for the verdict.');
    return this._atomic(now => {
      const lease = this._lease(userId,leaseId);
      if (!lease.resultId) fail(409,'Choose a report to review first.');
      const prior = this._get('SELECT * FROM ar_reviews WHERE leaseId=?',lease.id);
      if (prior) {
        if (prior.body!==body || prior.verdict!==verdict) fail(409,'A different review was already submitted.');
        return this._result(lease.resultId);
      }
      this._active(lease);
      const result = this._result(lease.resultId);
      if (result.status !== 'review') fail(409,'This report has already been decided.');
      if (result.userId===userId || result.reviews.some(v=>v.userId===userId))
        fail(403,'This assignment needs an independent contributor.');
      this._run("UPDATE ar_leases SET status='submitted' WHERE id=?",lease.id);
      this._run('INSERT INTO ar_reviews VALUES(?,?,?,?,?,?)',result.id,lease.id,userId,body,now,verdict);
      this._event(lease,now,'review',verdict==='accept' ? 'Recommended acceptance.' : 'Requested revisions.');
      // Two matching independent votes decide. A split needs one more reviewer.
      const matching = [...result.reviews,{userId,verdict}].filter(v=>v.verdict===verdict);
      if (matching.length===2) this._settle(result,verdict,matching,now);
      return this._result(result.id);
    });
  }

  _settle(result,verdict,matching,now) {
    const accepted = verdict==='accept';
    const {project,revision,taskId} = result;
    const task = this._get('SELECT * FROM ar_tasks WHERE project=? AND revision=? AND id=?',project,revision,taskId);
    this._run('UPDATE ar_results SET status=? WHERE id=?',accepted ? 'accepted' : 'revise',result.id);
    const award = (userId,points) => this._run('INSERT INTO ar_awards VALUES(?,?,?,?,?,?)',
      id(),project,userId,points,result.id,now);
    for (const reviewer of matching) award(reviewer.userId,1);
    if (accepted) {
      award(result.userId,task.points);
      if (result.followUp && !task.parentId) this._followUp(result,task);
    }
    this._event(result,now,verdict,accepted ? 'Report accepted by independent reviewers.' :
      'Reviewers requested revisions. The question is open again.',result.id);
  }

  // At most one extra question per accepted catalog task, never recursively.
  _followUp(result,task) {
    const {project,revision,followUp} = result;
    const normalized = value => value.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
    const existing = this._all('SELECT question FROM ar_tasks WHERE project=? AND revision=?',project,revision);
    if (existing.some(row=>normalized(row.question)===normalized(followUp))) return;
    const title = 'Follow-up · '+Array.from(task.title).slice(0,74).join('');
    this._run('INSERT INTO ar_tasks VALUES(?,?,?,?,?,?,?,?,?)',
      project,revision,'follow-'+id(),title,followUp,'synthesis',POINTS.synthesis,task.listed,result.id);
  }
}

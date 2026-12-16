import { createHash } from 'node:crypto';

// Keep sensitive reports, keys, review text and unpublished votes out of the audit.
export function initAudit(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS ar_audit (
    seq INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
    object TEXT NOT NULL, at TEXT NOT NULL, previous TEXT NOT NULL, hash TEXT NOT NULL UNIQUE
  ) STRICT`);
}
const digest=({seq,actor,action,object,at,previous})=>createHash('sha256')
  .update(JSON.stringify([seq,actor,action,object,at,previous])).digest('hex');

export function appendAudit(db,actor,action,object,at=new Date().toISOString()) {
  const prior=db.prepare('SELECT seq,hash FROM ar_audit ORDER BY seq DESC LIMIT 1').get();
  const entry={seq:(prior?.seq??0)+1,actor,action,object,at,previous:prior?.hash??''};
  const hash=digest(entry);
  db.prepare('INSERT INTO ar_audit VALUES(?,?,?,?,?,?,?)')
    .run(entry.seq,actor,action,object,at,entry.previous,hash);
  return hash;
}

export function verifyAudit(db) {
  let head='',count=0;
  for (const row of db.prepare('SELECT * FROM ar_audit ORDER BY seq').iterate()) {
    if (row.seq!==count+1 || row.previous!==head || row.hash!==digest(row)) {
      return {ok:false,head,count,invalidAt:count+1};
    }
    head=row.hash;
    count++;
  }
  return {ok:true,head,count};
}

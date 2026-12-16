import {createHash} from 'node:crypto';
import {check} from './auth.mjs';

export function initReceipts(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS ar_receipts (
    principal TEXT NOT NULL, token TEXT NOT NULL, digest TEXT NOT NULL, output TEXT,
    expires INTEGER NOT NULL, PRIMARY KEY(principal,token)
  ) STRICT; CREATE INDEX IF NOT EXISTS ar_receipts_expires ON ar_receipts(expires)`);
}

// One database transaction per authenticated research write, including its response.
// Credentials and private issue bodies must never be copied into a receipt.
export function mutate(db,req,path,body,id,agent,now,run) {
  const token=req.headers['idempotency-key'];
  if(token===undefined) return run();
  check(/^[A-Za-z0-9:_.-]{1,128}$/.test(token),400,'Invalid Idempotency-Key.');
  const digest=createHash('sha256').update(JSON.stringify([path,body])).digest('hex');
  const principal=JSON.stringify([id,agent?.id]);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM ar_receipts WHERE expires<=?').run(now());
    const row=db.prepare('SELECT digest,output FROM ar_receipts WHERE principal=? AND token=?').get(principal,token);
    let response;
    if(row) {
      check(row.digest===digest,409,'That Idempotency-Key already identifies another request.');
      check(row.output!==null,409,'The original response has been withdrawn.');
      response=JSON.parse(row.output);
    } else {
      response=run();
      db.prepare('INSERT INTO ar_receipts VALUES(?,?,?,?,?)')
        .run(principal,token,digest,JSON.stringify(response),now()+86400000);
    }
    db.exec('COMMIT');
    return response;
  } catch(error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

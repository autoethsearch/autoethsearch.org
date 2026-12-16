// Verify local recovery material without opening the live DB or contacting a remote.
import {DatabaseSync} from 'node:sqlite';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream,lstatSync,readdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {recent} from './common.mjs';

export function checkLocalBackup(directory,now) {
  // The host creates each file by atomic rename after SQLite's online backup.
  const name=readdirSync(directory).filter(n=>/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.db$/.test(n)).sort().at(-1);
  if(!name)return false;
  const file=join(directory,name);
  const info=lstatSync(file);
  if(!info.isFile()||(info.mode&0o077)||!recent(info.mtime.toISOString(),now,35))return false;
  const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    db.prepare('SELECT id FROM users LIMIT 1').get();
    return db.prepare('PRAGMA quick_check').get().quick_check==='ok'&&!db.prepare('PRAGMA foreign_key_check').get();
  } finally { db.close(); }
}

export async function checkReceipt(path,row) {
  if(typeof row.name!=='string'||!/^([\dT.Z-]{24}-[a-f0-9-]{36}\.sqlite\.gpg|catalog-[a-f0-9]{64}\.json)$/.test(row.name))return false;
  const file=join(dirname(path),row.name);
  if(!lstatSync(file).isFile())return false;
  const hash=createHash('sha256');
  for await (const bytes of createReadStream(file))hash.update(bytes);
  return hash.digest('hex')===row.sha256;
}

// A local smoke test for the actual recipient. No DB reads, upload or plaintext file.
export function checkEncryption({GNUPGHOME, BACKUP_RECIPIENT, BACKUP_REMOTE},run=execFileSync) {
  const home=GNUPGHOME&&lstatSync(GNUPGHOME);
  if(!home?.isDirectory()||(home.mode&0o077))throw Error('Use a dedicated private GNUPGHOME');
  if(!/^[a-f0-9]{40}$/i.test(BACKUP_RECIPIENT))throw Error('Supply the verified public key fingerprint');
  if(!/^s3:\/\/[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\/[\w./-]+$/.test(BACKUP_REMOTE))
    throw Error('Set BACKUP_REMOTE to s3://bucket/private-prefix');
  const gpg=(...args)=>run('gpg',['--homedir',GNUPGHOME,'--no-options','--batch','--no-auto-key-locate',...args],
    {input:'Autoethsearch encryption check',stdio:['pipe','pipe','ignore'],timeout:15000});
  if(gpg('--with-colons','--list-secret-keys').toString().match(/^sec:/m))
    throw Error('Never use a private keyring on the backup host');
  const encrypted=gpg('--trust-model','always','--recipient',BACKUP_RECIPIENT,'--output','-','--encrypt');
  if(!encrypted?.length)throw Error('Encryption check failed');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    checkEncryption(process.env);
    console.log('Public key encryption works. Bucket access, retention and restore still require an off-host test.');
  } catch {
    console.error('Check the private, public-key-only GNUPGHOME, recipient fingerprint, key validity and S3 prefix.');
    process.exitCode=1;
  }
}

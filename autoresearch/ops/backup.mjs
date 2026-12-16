// Use SQLite's online backup API so committed data in the WAL is included.
// Only encrypted, integrity-checked files can leave the host.
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createReadStream,existsSync,linkSync,mkdirSync,mkdtempSync,readdirSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

async function digest(file) {
  const hash=createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}
function inspect(file) {
  const db=new DatabaseSync(file);
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA journal_mode=DELETE;');
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())
      throw Error('SQLite integrity check failed');
    const counts={};
    for(const table of ['users','ar_projects','ar_tasks','ar_leases','ar_results','ar_awards'])
      counts[table]=db.prepare('SELECT count(*) AS n FROM '+table).get().n;
    return counts;
  } finally {db.close();}
}
function gpg(args) {
  execFileSync('gpg',['--no-options','--batch','--no-auto-key-locate',...args],{stdio:'ignore',timeout:300_000});
}
function store(path,uri,sha256) {
  const match=/^s3:\/\/([a-z0-9][a-z0-9.-]{1,61}[a-z0-9])\/([\w./-]+)$/.exec(uri);
  if(!match||!path.endsWith('.gpg'))throw Error('Use an encrypted archive and s3://bucket/prefix');
  // Explicit checksum, conditional write and one predictable object name. The
  // uploader only needs PutObject. Retention and deletion controls belong on S3.
  execFileSync('aws',['s3api','put-object','--bucket',match[1],'--key',match[2],
    '--body',path,'--if-none-match','*','--checksum-sha256',Buffer.from(sha256,'hex').toString('base64'),
    '--no-cli-pager'],{stdio:'ignore',timeout:300_000});
}
export async function snapshot({database,directory,recipient,remote,upload=store}) {
  if(!database||!statSync(database).isFile())throw Error('Set DB_PATH to the live SQLite file');
  if(!/^[a-fA-F0-9]{40}$/.test(recipient))throw Error('Specify the trusted GnuPG recipient fingerprint');
  mkdirSync(directory,{recursive:true,mode:0o700});
  if(statSync(directory).mode&0o077)throw Error('Use a private backup directory (mode 0700)');
  const tmp=mkdtempSync(join(directory,'.backup-'));
  try {
    const file=join(tmp,'snapshot.sqlite');
    const db=new DatabaseSync(database,{readOnly:true});
    try {await backup(db,file);} finally {db.close();}
    const counts=inspect(file);
    const createdAt=new Date().toISOString();
    const name=createdAt.replaceAll(':','-')+'-'+randomUUID()+'.sqlite.gpg';
    const target=join(directory,name);
    gpg(['--trust-model','always','--recipient',recipient,'--output',join(tmp,'encrypted'),'--encrypt',file]);
    renameSync(join(tmp,'encrypted'),target);
    const sha256=await digest(target);
    const uri=remote?remote.replace(/\/$/,'')+'/'+name:null;
    if(uri)await upload(resolve(target),uri,sha256);
    const receipt={createdAt,name,sha256,uri,counts};
    writeFileSync(join(tmp,'receipt'),JSON.stringify(receipt)+'\n',{mode:0o600});
    renameSync(join(tmp,'receipt'),join(directory,'latest.json'));
    // Keep a day of local ciphertext on a 15-minute schedule. Remote retention
    // remains independent and must be configured on the off-host bucket.
    const archives=readdirSync(directory).filter(n=>/^[\dT.Z-]{24}-[a-f0-9-]{36}\.sqlite\.gpg$/.test(n)).sort();
    for(const old of archives.slice(0,-96))rmSync(join(directory,old));
    return receipt;
  } finally {rmSync(tmp,{recursive:true,force:true});}
}

export async function restore(source,expected,destination) {
  if(existsSync(destination))throw Error('Restore requires an unused destination');
  if(!/^[0-9a-f]{64}$/.test(expected)||await digest(source)!==expected)throw Error('Backup checksum mismatch');
  const tmp=mkdtempSync(join(dirname(destination),'.restore-'));
  try {
    const file=join(tmp,'restored.sqlite');
    gpg(['--output',file,'--decrypt',resolve(source)]);
    const counts=inspect(file);
    // Never resurrect expired or subsequently revoked access on recovery.
    const db=new DatabaseSync(file);
    try {
      db.exec('PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE;');
      for(const table of ['sessions','login_context','oauth','agents','assignment_keys','ar_heads','ar_receipts'])
        if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(table))db.exec('DELETE FROM '+table);
      db.exec('COMMIT;');
    } finally {db.close();}
    inspect(file);
    linkSync(file,destination); // atomic, and refuses to replace an existing DB
    return counts;
  } finally {rmSync(tmp,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const [action,file,checksum,out]=process.argv.slice(2);
  if(action==='snapshot') {
    const {DB_PATH,BACKUP_DIR,BACKUP_RECIPIENT,BACKUP_REMOTE}=process.env;
    console.log(JSON.stringify(await snapshot({database:DB_PATH,directory:BACKUP_DIR,recipient:BACKUP_RECIPIENT,remote:BACKUP_REMOTE})));
  } else if(action==='restore'&&file&&checksum&&out) console.log(JSON.stringify(await restore(file,checksum,out)));
  else throw Error('Use snapshot or restore ARCHIVE SHA256 NEW_PATH');
}

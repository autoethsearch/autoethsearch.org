import { randomBytes, randomUUID, createHash } from 'node:crypto';

const token = () => randomBytes(32).toString('base64url');
const hash = value => createHash('sha256').update(value).digest('base64url');
const day = 86400;
export function check(condition, status, message) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
export function line(text, max, optional=false) {
  check(typeof text==='string' && text.isWellFormed() && (optional || text.trim()) && text.length<=max &&
    !/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(text),400,'Enter plain text up to '+max+' characters.');
  return text.trim();
}
function cookie(req,name) {
  return req.headers.cookie?.split(/;\s*/).find(c=>c.startsWith(name+'='))?.slice(name.length+1) || '';
}
export function accounts(db,{ origin, github, now=Date.now, request=fetch }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, bio TEXT NOT NULL, createdAt TEXT NOT NULL,
      providerId TEXT UNIQUE, github TEXT UNIQUE, demo INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, userId TEXT REFERENCES users(id), expires INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS oauth (state TEXT PRIMARY KEY, verifier TEXT NOT NULL, expires INTEGER) STRICT;
    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, name TEXT NOT NULL, project TEXT NOT NULL,
      userId TEXT REFERENCES users(id), expires INTEGER NOT NULL, createdAt TEXT NOT NULL, target TEXT, result TEXT, pin TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS assignment_keys (leaseId TEXT PRIMARY KEY, agentId TEXT NOT NULL) STRICT;
  `);
  const query = sql=>db.prepare(sql);
  const secure = origin.startsWith('https://');
  const prefix = secure?'__Host-ar_':'ar_';
  const set = (res,key,value,seconds)=>res.appendHeader('Set-Cookie',
    prefix+key+'='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+seconds+(secure?'; Secure':''));
  function clearExpired() {
    for(const table of ['sessions','oauth','agents']) query('DELETE FROM '+table+' WHERE expires<=?').run(now());
  }
  function session(req,res,id) {
    const key = token();
    query('DELETE FROM sessions WHERE digest=?').run(hash(cookie(req,prefix+'session')));
    query('INSERT INTO sessions VALUES (?,?,?)').run(hash(key),id,now()+7*day*1000);
    set(res,'session',key,7*day);
    return id;
  }
  function identify(req) {
    if(req.headers.authorization!==undefined) {
      const match = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization);
      const agent = match && query('SELECT id,userId,project,target,result FROM agents WHERE digest=? AND expires>?')
        .get(hash(match[1]),now());
      check(agent,401,'Agent key expired or revoked.');
      return {id:agent.userId,agent};
    }
    const row = query('SELECT userId FROM sessions WHERE digest=? AND expires>?').get(hash(cookie(req,prefix+'session')),now());
    return {id:row?.userId ?? null};
  }
  const callback=origin+'/auth/github/callback';
  const redirect=(res,url)=>res.writeHead(303,{Location:url}).end();
  async function login(req,res,url) {
    check(github?.id && github?.secret,503,'GitHub sign-in is unavailable on this preview.');
    if (url.pathname==='/login/github') {
      clearExpired();
      const state=token(), verifier=token();
      query('INSERT INTO oauth VALUES(?,?,?)').run(hash(state),verifier,now()+600000);
      set(res,'state',state,600);
      return redirect(res,'https://github.com/login/oauth/authorize?'+new URLSearchParams({
        client_id:github.id,redirect_uri:callback,state,scope:'',code_challenge:hash(verifier),code_challenge_method:'S256'
      }));
    }
    const state=url.searchParams.get('state'), code=url.searchParams.get('code');
    check(state && state===cookie(req,prefix+'state') && code,403,'Sign-in could not be verified. Start again from Account.');
    const flow=query('DELETE FROM oauth WHERE state=? AND expires>? RETURNING verifier').get(hash(state),now());
    check(flow,403,'Sign-in expired. Start again from Account.');
    set(res,'state','',0);
    const get=async (target,init)=>{
      const response=await request(target,{...init,signal:AbortSignal.timeout(9000),redirect:'error'});
      check(response.ok,502,'GitHub is unavailable. Try again later.');
      return response.json();
    };
    const result=await get('https://github.com/login/oauth/access_token',{
      method:'POST',headers:{Accept:'application/json'},body:new URLSearchParams({
        client_id:github.id,client_secret:github.secret,code,redirect_uri:callback,code_verifier:flow.verifier
      })
    });
    check(result.access_token && !result.scope,403,'Sign-in requires a dedicated public-profile GitHub app.');
    const profile=await get('https://api.github.com/user',{headers:{Authorization:'Bearer '+result.access_token,'User-Agent':'ethereum-autoresearch'}});
    check(Number.isSafeInteger(profile.id) && typeof profile.login==='string',502,'Missing public GitHub identity.');
    const login=line(profile.login,50), provider=String(profile.id);
    // Only the stable provider ID can reopen an account. Handles may be reassigned.
    query('UPDATE users SET github=NULL WHERE github=? AND providerId<>?').run(login,provider);
    const account=query(`INSERT INTO users (id,name,bio,createdAt,providerId,github) VALUES(?,?,'',?,?,?)
      ON CONFLICT(providerId) DO UPDATE SET github=excluded.github RETURNING id`)
      .get(randomUUID(),login,new Date(now()).toISOString(),provider,login);
    session(req,res,account.id);
    return redirect(res,'/account/');
  }
  const agentFields = 'id,name,project,target,result,createdAt,expires';
  return {
    identify, login, clearExpired,
    guest(req,res) {
      clearExpired();
      const id=randomUUID();
      query("INSERT INTO users (id,name,bio,createdAt) VALUES(?,?,'',?)").run(id,'Orbit-'+id.slice(0,6),new Date(now()).toISOString());
      return session(req,res,id);
    },
    profile(id,{name,bio}) {
      query('UPDATE users SET name=?,bio=? WHERE id=?').run(line(name,40),line(bio,160,true),id);
    },
    logout(req,res) {
      query('DELETE FROM sessions WHERE digest=?').run(hash(cookie(req,prefix+'session')));
      set(res,'session','',0);
    },
    publicUsers:()=>query('SELECT id,name,bio,createdAt,github,demo FROM users ORDER BY createdAt DESC').all(),
    agents:id=>query('SELECT '+agentFields+' FROM agents WHERE userId=? AND expires>? ORDER BY createdAt DESC').all(id,now()),
    start({name,project,taskId,resultId,pin}) {
      clearExpired();
      const key=token(), id=randomUUID(), expires=now()+600000;
      query('INSERT INTO agents (id,digest,name,project,expires,createdAt,target,result,pin) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id,hash(key),line(name,40),project,expires,new Date(now()).toISOString(),taskId??null,resultId??null,pin??null);
      return {key,approvalUrl:origin+'/connect/'+id+'/',expires};
    },
    pending(id) {
      const agent=query('SELECT '+agentFields+' FROM agents WHERE id=? AND userId IS NULL AND expires>?').get(id,now());
      check(agent,404,'This connection link has expired or was already used.');
      return agent;
    },
    approve(userId,id) {
      const change=query('UPDATE agents SET userId=?,expires=? WHERE id=? AND userId IS NULL AND expires>?')
        .run(userId,now()+7*day*1000,id,now());
      check(change.changes,409,'This request has expired or already been approved.');
    },
    revoke(userId,id) {
      check(query('DELETE FROM agents WHERE id=? AND userId=?').run(id,userId).changes,404,'Agent not found.');
    }
  };
}

import {createHash} from 'node:crypto';
import {history} from './history.mjs';

// Cache only the public portion. Every request still authenticates, filters
// sessions and connections by expiry, and recomputes current operations state.
export function publicState(db,now,read) {
  const checkpoint=history(db);
  const external=db.prepare('PRAGMA data_version');
  const local=db.prepare('SELECT total_changes() AS n');
  const generation=()=>external.get().data_version;
  const version=source=>source+':'+local.get().n;
  let cache;
  return ()=>{
    const time=now(),source=generation(),key=version(source);
    if(cache&&cache.key===key&&cache.start<=time&&time<cache.until) return cache;
    const data=read();
    const day=86_400_000;
    let until=Math.min(time+45_000,(Math.floor(time/day)+1)*day);
    for(const l of data.leases) {
      if(l.status!=='active') continue;
      until=Math.min(until,Date.parse(l.expiresAt),Date.parse(l.lastHeartbeat)+3_600_000,
        Date.parse(l.lastProgress)+10_800_000);
    }
    const hash=createHash('sha256').update(JSON.stringify(data)).digest('hex');
    // A concurrent external write invalidates this generation. Do not pin
    // potentially mixed state to disk or use it for the next request.
    if(source===generation()) checkpoint(data,new Date(time).toISOString(),()=>source===generation());
    cache={data,hash,key:version(source),start:time,until};
    return cache;
  };
}

export function conditionalState(req,res,state,publicHash,personal) {
  const variant=[publicHash,state.githubEnabled,state.operations,personal];
  const tag='W/"'+createHash('sha256').update(JSON.stringify(variant)).digest('base64url')+'"';
  res.setHeader('ETag',tag);
  res.setHeader('Vary','Cookie, Authorization, Accept-Encoding');
  res.setHeader('Cache-Control','private, no-store');
  // A weak validator intentionally excludes this clock sample.
  res.setHeader('X-Server-Time',state.now);
  if(req.headers['if-none-match']?.split(',').some(t=>t.trim()===tag)) {
    res.writeHead(304).end();
    return;
  }
  return personal?{...state,...personal}:state;
}

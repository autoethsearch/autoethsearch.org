// Fixed-function worker. stdin is one bounded blob. No contributor-supplied
// script, command, digest algorithm, output path or network endpoint.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const [oid,from,to,expected]=process.argv.slice(2);
const bytes=readFileSync(0);
if(bytes.length>1024*1024||createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')!==oid)
  throw Error('Invalid source object');
function verify() {
  let selected=bytes;
  if(from) {
    // Count LF-delimited lines, retaining CRLF and the final LF if present.
    let start=0,end=0,n=1;
    while(start<bytes.length&&n<Number(from)){
      const newline=bytes.indexOf(10,start);
      start=newline<0?bytes.length:newline+1;
      n++;
    }
    end=start;
    while(end<bytes.length&&n<=Number(to)) {
      const newline=bytes.indexOf(10,end);
      end=newline<0?bytes.length:newline+1;
      n++;
    }
    if(end===start||n<=Number(to))return {status:'mismatch'};
    selected=bytes.subarray(start,end);
  }
  const sha256=createHash('sha256').update(selected).digest('hex');
  return {status:!expected||expected===sha256?'matched':'mismatch',sha256,bytes:selected.length};
}
process.stdout.write(JSON.stringify(verify()));

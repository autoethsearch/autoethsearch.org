import type { SnapshotLease } from "@sphincs/checker";
import type { FindingRow } from "./data.ts";
import { reviewBasis, reviewGap } from "./review-basis.ts";
import { publicFinding } from "./review-events.ts";

type Lease = Pick<SnapshotLease,"id"|"task"|"holder"|"kind"|"issued_at">;
type Receipt = {lease:string|null; task:string|null; holder:number; number:number};
type Target = (task:string) => {finding:string; round?:number} | null;
type Evidence = {href:string; label:string};

// Never join on task or handle alone. A single lease can yield multiple
// records, but a duplicated lease ID cannot identify a unique assignment.
export function startEvidence(leases:Lease[], claims:FindingRow[], receipts:Receipt[], targetFor:Target, now:number) {
  const starts = new Map<string,Lease|null>();
  for (const l of leases) starts.set(l.id,starts.has(l.id) ? null : l);
  const links = new Map<string,Evidence[]>();
  function add(l:Lease,href:string,label:string) {
    const rows = links.get(l.id) ?? [];
    rows.push({href,label});
    links.set(l.id,rows);
  }
  function inWindow(l:Lease,created:string) {
    const day = Date.parse(created);
    return day <= now && Math.floor(day/86400000) >= Math.floor(Date.parse(l.issued_at)/86400000);
  }
  for (const p of receipts) {
    const l = p.lease && starts.get(p.lease);
    if (l && l.task === p.task && l.holder === p.holder && Date.parse(l.issued_at) <= now)
      add(l,"/board/queue/#pr-"+p.number,"Open PR #"+p.number+" · checks");
  }
  for (const f of claims) {
    if (!publicFinding(f) || !f.bundle || !(Date.parse(f.created) <= now)) continue;
    const claim = f.bundle.finding.data;
    const start = starts.get(claim.lease);
    const gap = reviewGap(f);
    const url = "/findings/"+f.id+"/";
    if (start && start.task === claim.task && f.authors.includes(start.holder) && inWindow(start,f.created)) {
      const basis = !gap && reviewBasis(f);
      add(start,url+(basis ? "#"+basis.anchor : f.outcome ? "#quorum-h" : ""),
        f.id+" · "+(gap ?? f.state.replaceAll("-"," "))+(basis ? " · "+basis.label : ""));
    }
    const votes = new Map(f.outcome?.reviews.map(v => [v.id,v]));
    for (const {data:r} of f.bundle.reviews) {
      const l = starts.get(r.lease);
      if (!l || l.kind !== "finding-review" || r.subject !== f.id ||
          r.authors?.[0] !== l.holder || !inWindow(l,r.created)) continue;
      const target = targetFor(l.task);
      if (target?.finding !== f.id || (target.round !== undefined && target.round !== r.review_round)) continue;
      const vote = votes.get(r.id);
      const status = gap ?? (f.outcome && r.review_round < f.outcome.review_round ? "Earlier round" :
        !vote ? "Not evaluated" : vote.counted ? "Counted this round" : "Not counted");
      add(l,url+"#"+r.id,r.id+" · "+r.verdict+" · "+status);
    }
  }
  return links;
}

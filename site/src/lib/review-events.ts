import { utc } from "./format.ts";
import type { ActivityItem, FindingRow, SiteDesignation } from "./data.ts";
import { automaticState, automaticWindow, reviewBasis, reviewGap } from "./review-basis.ts";

export function publicFinding(f:FindingRow) {
  return f.source === "repo" && f.bundle && f.state !== "redacted" &&
    !f.bundle.decisions.some(({data}) => data.kind === "redaction" || data.outcome === "redacted");
}

// The feed and finding page describe votes against the same current round.
export function recordNotes(f:FindingRow,days:number,now:Date) {
  const notes = new Map<string,string>();
  const gap = reviewGap(f);
  const basis = reviewBasis(f);
  const later = new Set(automaticWindow(f,days,now)?.later);
  const reviews = new Map(f.outcome?.reviews.map(v => [v.id,v]));
  for (const {data:r} of f.bundle?.reviews ?? []) {
    const vote = reviews.get(r.id);
    notes.set(r.id,gap ?? (f.outcome && r.review_round < f.outcome.review_round ? "Earlier round" :
      !vote ? "Not evaluated" : !vote.counted ? "Not counted" :
      later.has(r.id) ? "Counted this round, after the model cutoff" : "Counted this round"));
  }
  for (const {data:d} of f.bundle?.decisions ?? []) {
    notes.set(d.id,gap ?? (basis?.anchor === d.id ? "Sets the current outcome" : "Decision history"));
  }
  return notes;
}

interface Milestone {
  anchor:string;
  label:string;
  note:string;
  authors:number[];
}

// A designation is a snapshot of the latest automatic assessment, not an
// account action. Only publish its structured verdict and dated milestones.
function modelEvents(f:FindingRow, model:SiteDesignation | undefined, now:number) {
  if (model?.object !== f.id || model.kind !== "finding" || !(Date.parse(model.at) <= now)) return [];
  const start = Date.parse(model.at);
  const anchor = "auto-h-"+f.id;
  const dated = (at:string) => Date.parse(at) >= start && Date.parse(at) <= now;
  const uncertain = (model.status === "confirmed" && !!model.confirmed_at && !dated(model.confirmed_at)) ||
    (!!model.prover_verification?.at && !dated(model.prover_verification.at));
  const state = automaticState(model,f.outcome?.designation?.overturned === true);
  const basis = reviewGap(f) ?? (reviewBasis(f)?.source === "automatic" ? "Sets the current outcome" : null);
  const events = [{
    key:"assessment", at:model.at, anchor, label:"Automatic review · "+model.verdict,
    note:uncertain ? "Assessment timing unconfirmed · No reviewer vote" :
      ["Now "+state,"No reviewer vote",basis].filter(Boolean).join(" · "),
  }];
  function milestone(key:string,at:string | null | undefined,label:string) {
    if (at && dated(at)) {
      events.push({key,at,anchor,label,note:"No additional vote"});
    }
  }
  if (model.status === "confirmed") milestone("confirmation",model.confirmed_at,"Maintainer confirmed automatic review");
  milestone("verification",model.prover_verification?.at,"Prover verification recorded");
  return events;
}

// Group by the recorded UTC day. A date-only record cannot establish the
// order of a decision and a review on the same day.
export function reviewTimeline(f:FindingRow, model:SiteDesignation | undefined, days:number, now:Date) {
  if (!publicFinding(f) || !f.bundle) return [];
  const notes = recordNotes(f,days,now);
  const groups = new Map<string,Milestone[]>();
  function add(date:string | null | undefined, event:Milestone) {
    const at = Date.parse(date ?? "");
    if (!(at <= now.getTime())) return;
    const day = new Date(at).toISOString().slice(0,10);
    if (!groups.has(day)) groups.set(day,[]);
    groups.get(day)!.push(event);
  }
  add(f.created,{anchor:"claim-h",label:"Claim reported",note:f.id,authors:f.authors});
  for (const {data:r} of f.bundle.reviews) {
    if (r.subject !== f.id) continue;
    add(r.created,{anchor:r.id,label:"Round "+r.review_round+" · "+r.verdict,
      note:notes.get(r.id)!,authors:r.authors ?? []});
  }
  for (const {data:d} of f.bundle.decisions) {
    if (d.subject !== f.id) continue;
    add(d.created,{anchor:d.id,label:"Maintainer decision · "+d.outcome+
      (d.review_round_new ? " · New round "+d.review_round_new : ""),
      note:notes.get(d.id)!,authors:d.authors ?? []});
  }
  for (const event of modelEvents(f,model,now.getTime())) {
    add(event.at,{anchor:event.anchor,label:event.label,note:event.note,authors:[]});
  }
  return [...groups].sort(([a],[b]) => b.localeCompare(a));
}

// Keep the reviewer as the event actor. The subject points to the exact
// review or decision within the finding, independent of the actor's name.
export function reviewEvents(findings:FindingRow[],days:number,now:Date) {
  const events = new Map<string,{subject:string; anchor:string; detail:string; updated?:string}>();
  for (const f of findings) {
    if (!publicFinding(f) || !f.bundle) continue;
    const notes = recordNotes(f,days,now);
    for (const {data:r} of f.bundle.reviews) {
      if (r.subject !== f.id) continue;
      const note = notes.get(r.id);
      events.set(r.id,{subject:f.id,anchor:r.id,detail:f.id+" · Round "+r.review_round+" · "+note,
        updated:recordUpdate(r,now)});
    }
    for (const {data:d} of f.bundle.decisions) {
      if (d.subject !== f.id) continue;
      const note = notes.get(d.id);
      events.set(d.id,{subject:f.id,anchor:d.id,detail:f.id+" · "+note,updated:recordUpdate(d,now)});
    }
  }
  return events;
}

function recordUpdate(record:{created:string;updated:string},now:Date) {
  const changed = Date.parse(record.updated);
  return changed > Date.parse(record.created) && changed <= now.getTime() ? record.updated : undefined;
}

export function reviewSubscriptions(findings:FindingRow[],events:ActivityItem[],now:number,models?:ReadonlyMap<string,SiteDesignation>) {
  const bySubject = new Map<string,ActivityItem[]>();
  const byFinder = new Map<number,ActivityItem[]>();
  const records = new Map(events.filter(e => e.eventId === "record-"+e.object && Date.parse(e.at) <= now)
    .map(e => [e.object,e]));
  for (const f of findings) {
    const record = records.get(f.id);
    if (!record || !publicFinding(f) || !f.bundle) continue;
    const items = [record];
    const milestones = modelEvents(f,models?.get(f.id),now);
    if (milestones.length) {
      // Every coauthor shares the same Atom IDs. A later run is a new assessment.
      const run = Date.parse(milestones[0]!.at);
      const changed = Date.parse(record.updated ?? record.at);
      const latest = Math.max(...milestones.map(m=>Date.parse(m.at)),changed <= now ? changed : run);
      for (const event of milestones) {
        items.push({
          eventId:"model-"+f.id+"-"+run+"-"+event.key,
          actor:"SPHINCS Review",actorId:null,action:"published an update on",
          object:f.id,objectType:"findings",anchor:event.anchor,detail:event.label+" · "+event.note,
          at:event.at,updated:event.key === "assessment" ? new Date(latest).toISOString() : event.at,negative:false,
        });
      }
    }
    for (const {data} of [...f.bundle.reviews,...f.bundle.decisions]) {
      const item = records.get(data.id);
      if (item?.subject === f.id) items.push(item);
    }
    bySubject.set(f.id,items);
    for (const id of new Set(f.authors)) {
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      const all = byFinder.get(id) ?? [];
      for (const item of items) all.push(item);
      byFinder.set(id,all);
    }
  }
  return {bySubject,byFinder};
}

// The finder archive uses the Atom update order so a change to an older
// finding remains visible. Keep creation dates and other activity logs intact.
export function reviewUpdates(items:ActivityItem[]) {
  return items.map(item => {
    if (!item.updated || !(Date.parse(item.updated) > Date.parse(item.at))) return item;
    return {...item,at:item.updated,detail:["Recorded "+utc(item.at).text,item.detail].filter(Boolean).join(" · ")};
  }).sort((a,b) => Date.parse(b.at) - Date.parse(a.at));
}

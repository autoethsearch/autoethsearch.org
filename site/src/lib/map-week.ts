import { pageSize } from "./period.ts";

type Start = {id:string; holder:number; task:string; issued_at:string};
type Participant = {latest:Start; count:number};
type Week = {dates:string[]; blocks:{at:string; starts:Start[]}[]};

// Reuse the timeline's deduplicated starts and UTC buckets. Limit the public
// preview to the newest start on each topic, regardless of the cohort size.
export function mappedWeek(week: Week, topics: readonly string[]) {
  const indices = new Map(topics.map((id,i) => [id,i] as const).filter(([id])=>id));
  const people = new Set<number>();
  const days = week.dates.map(date => ({
    date, count:0, accounts:new Set<number>(),
    topics:new Map<number,{latest:Start; count:number; roster:Map<number,Participant>}>(),
  }));
  for (const block of [...week.blocks].reverse()) {
    const day = days[week.dates.indexOf(block.at.slice(0,10))];
    if (!day) continue;
    for (const start of block.starts) {
      const index = indices.get(start.task);
      if (index === undefined) continue;
      const topic = day.topics.get(index) ?? {latest:start,count:0,roster:new Map<number,Participant>()};
      topic.count++;
      // Each block is newest first. Map insertion order gives each account
      // one place in the roster even when it started several assignments.
      const person = topic.roster.get(start.holder);
      if (person) person.count++;
      else topic.roster.set(start.holder,{latest:start,count:1});
      day.topics.set(index,topic);
      day.count++;
      day.accounts.add(start.holder);
      people.add(start.holder);
    }
  }
  return {accounts:people.size, count:days.reduce((n,d) => n+d.count,0), days:days.map(d => ({
    date:d.date, count:d.count, accounts:d.accounts.size,
    topics:[...d.topics].map(([index,t]) => ({index,count:t.count,accounts:t.roster.size,latest:t.latest,roster:[...t.roster.values()]})),
  }))};
}

export const topicDayKey = (date:string,task:string,page:number) => date+"-"+task+"-"+page;
export const topicDayUrl = (date:string,task:string,page=1) => "/fleet/topics/"+topicDayKey(date,task,page)+"/";

export const topicMapUrl = (date:string,task:string) =>
  "/fleet/?focus="+encodeURIComponent(task)+"&day="+date+"#map";
export const topicAccountAnchor = (id:number) => "account-u"+id;

type TopicActivity = {
  index:number;
  task:string;
  latestDate:string;
  total:number;
  days:Map<string,{count:number;href:string}>;
};

// Use the exact order of the static day rosters. Profile generation does
// one account lookup regardless of how many other people started work.
export function accountTopics(history:ReturnType<typeof mappedWeek> | null) {
  const people = new Map<number,Map<number,TopicActivity>>();
  for (const {date,topics} of history?.days ?? []) {
    for (const {index,latest,roster} of topics) {
      roster.forEach(({latest:{holder},count},i)=>{
        const rows = people.get(holder) ?? new Map<number,TopicActivity>();
        const row = rows.get(index) ?? {index,task:latest.task,latestDate:date,total:0,days:new Map()};
        const href = topicDayUrl(date,latest.task,1+Math.floor(i/pageSize))+"#"+topicAccountAnchor(holder);
        row.days.set(date,{count,href});
        row.total += count;
        row.latestDate = date;
        rows.set(index,row);
        people.set(holder,rows);
      });
    }
  }
  return people;
}

import { describe, expect, it } from "vitest";
import { makeEnv } from "./helpers.ts";
import { run } from "../src/db.ts";

describe("public board", () => {
  it("returns compact task state, hides holder IDs and notes, and excludes expired leases", async () => {
    const env = makeEnv();
    await env.signIn(41, "board-holder");
    run(env.ctx.db, "UPDATE tasks SET slots = 1 WHERE id = 'TASK-000001'");
    run(env.ctx.db, `INSERT INTO leases (id, task, slot, holder, kind, agent, issued_at, last_heartbeat_at, expires_at, hard_deadline, state, last_checkpoint_at)
      VALUES ('lease-secret-id', 'TASK-000001', 1, 41, 'review', '{}', ?, ?, ?, ?, 'active', ?)`,
      env.clock.now().toISOString(), env.clock.now().toISOString(), new Date(env.clock.now().getTime() + 1000).toISOString(), new Date(env.clock.now().getTime() + 60_000).toISOString(), env.clock.now().toISOString());
    const response = await env.req("GET", "/api/v1/board");
    const body = await response.json() as { schema: string; generated_at: string; assignment_capacity: { free: number; uncapped: number }; tasks: Array<Record<string, unknown>> };
    const task = body.tasks.find((entry) => entry.id === "TASK-000001")!;
    expect(body.schema).toBe("sphincs-board/1");
    expect(new Date(body.generated_at).toISOString()).toBe(body.generated_at);
    expect(task).toEqual({ id: "TASK-000001", state: "full", slots: 1, active: 1, fulfilled: 0, holders: ["board-holder"] });
    expect(JSON.stringify(body)).not.toContain("lease-secret-id");
    expect(Object.keys(task).sort()).toEqual(["active", "fulfilled", "holders", "id", "slots", "state"]);
    expect(response.headers.get("cache-control")).toBe("public, max-age=15");
    env.clock.advance(1001);
    expect((await env.req("GET", "/api/v1/board")).headers.get("cache-control")).toBe("public, max-age=13");
    env.clock.advance(15_000);
    const expired = await (await env.req("GET", "/api/v1/board")).json() as typeof body;
    const expiredTask = expired.tasks.find((entry) => entry.id === "TASK-000001")!;
    // Dispatch still reserves this slot until the expiry sweep updates occupancy.
    expect(expired.assignment_capacity).toEqual(body.assignment_capacity);
    expect(expiredTask).toMatchObject({ state: "open", active: 0, holders: [] });
    run(env.ctx.db, "UPDATE leases SET state = 'fulfilled' WHERE task = 'TASK-000001'");
    env.clock.advance(15_000);
    const fulfilled = await (await env.req("GET", "/api/v1/board")).json() as typeof body;
    expect(fulfilled.assignment_capacity).toEqual(body.assignment_capacity);
    expect(fulfilled.tasks.find((t) => t.id === "TASK-000001")).toMatchObject({ state: "awaiting-outcome", active: 0, fulfilled: 1, holders: [] });
    expect(fulfilled.tasks.find((t) => t.id === "unsolicited-finding")).toMatchObject({ state: "open", slots: 0 });
  });
});

it("serves a bounded public feed without flags, unrelated rows or internal identifiers", async () => {
  const env = makeEnv();
  await env.signIn(41, "board-holder");
  const now = env.clock.now().toISOString();
  const lastMonth = new Date(env.clock.now().getTime() - 28 * 86400000).toISOString();
  run(env.ctx.db, `INSERT INTO leases (id, task, slot, holder, kind, agent, issued_at, last_heartbeat_at, expires_at, hard_deadline, state, last_checkpoint_at, ended_at)
    VALUES ('internal-id', 'TASK-000001', 1, 41, 'review', '{}', ?, ?, ?, ?, 'fulfilled', ?, ?)`, lastMonth,now,now,now,now,now);
  const add = (text: string, type = "progress", at = now, author = 41, flags = "[]") => run(env.ctx.db,
    "INSERT INTO notes(lease, task, author, type, content, at, flags) VALUES ('internal-id','TASK-000001',?,?,?,?,?)",
    author,type,text,at,flags);
  const read = async () => {
    const response = await env.req("GET", "/api/v1/field-notes");
    expect(response.headers.get("cache-control")).toBe("public, max-age=15");
    return await response.json() as { notes: { text:string }[] };
  };
  expect(await (await env.req("GET", "/api/v1/board")).json()).toMatchObject({field_notes:true});
  add("bad type","private");
  add("unrelated","progress",now,42);
  add("flagged","approach",now,41,'["flag"]');
  add("stale","progress",lastMonth);
  add("future","progress",new Date(env.clock.now().getTime()+60000).toISOString());
  add("a".repeat(501),"outcome");
  expect(await read()).toEqual({schema:"sphincs-field-notes/1",generated_at:now,
    notes:[{task:"TASK-000001",type:"outcome",at:now,login:"board-holder",text:"a".repeat(500)}]});
  for (let i=0;i<120;i++) add("message "+i);
  env.clock.advance(16000);
  const {notes} = await read();
  expect(notes).toHaveLength(20);
  expect(notes[0]!.text).toBe("message 119");
  expect(notes.at(-1)!.text).toBe("message 100");
  for (let i=0;i<100;i++) add("omitted","private");
  env.clock.advance(16000);
  expect((await read()).notes).toEqual([]);
});

it("reports recent first starts by account, including on the first board read", async () => {
  const env = makeEnv();
  const now = env.clock.now().getTime();
  const at = (delta:number) => new Date(now + delta).toISOString();
  let slot = 0;
  function lease(holder:number, age:number, state = "active", deadline = 10000) {
    const issued = at(-age);
    run(env.ctx.db, `INSERT INTO leases (id, task, slot, holder, kind, agent, issued_at, last_heartbeat_at, expires_at, hard_deadline, state, last_checkpoint_at)
      VALUES (?, 'TASK-000001', ?, ?, 'review', '{}', ?, ?, ?, ?, ?, ?)`,
      "internal-" + ++slot, slot, holder, issued, issued, at(60000), at(deadline), state, issued);
  }
  for (let id=1; id<=8; id++) await env.signIn(id+100, "helper-"+id);
  lease(101,599999);
  lease(101,1000);
  lease(102,600000);
  lease(103,86400000,"released");
  lease(103,10);
  lease(104,0);
  lease(104,0);
  // The earlier assignment is on the second topic. A tie across topics is ambiguous.
  run(env.ctx.db,"UPDATE leases SET task='TASK-000002' WHERE id IN ('internal-1','internal-6')");
  lease(105,10,"active",0);
  lease(106,5,"fulfilled");
  lease(107,-1);
  lease(108,20);
  run(env.ctx.db, "UPDATE people SET login = '' WHERE id = 108");
  const board = await (await env.req("GET","/api/v1/board")).json() as {
    first_start_count: number; first_starts: unknown[]; tasks: {id:string;holders:string[];active:number}[];
  };
  expect(board).toMatchObject({active_accounts:5,first_start_count:2,first_tasks:[["helper-1","TASK-000002"]]});
  expect(board.first_starts).toEqual([{login:"helper-4",at:at(0)},{login:"helper-1",at:at(-599999)}]);
  const task = board.tasks.find(t=>t.id==="TASK-000001")!;
  expect(task.holders).not.toContain("helper-7");
  expect(task.holders).not.toContain("");
  expect(task.active).toBe(task.holders.length+1);
});

it("bounds the first-start preview without truncating the roster during a burst", async () => {
  const env = makeEnv();
  const now = env.clock.now().getTime();
  const at = (delta:number) => new Date(now + delta).toISOString();
  for (let i=1; i<=125; i++) {
    run(env.ctx.db, "INSERT INTO people(id,login,created_at,updated_at) VALUES (?,?,?,?)", 1000+i,"worker-"+i,at(-60000),at(0));
    run(env.ctx.db, `INSERT INTO leases (id, task, slot, holder, kind, agent, issued_at, last_heartbeat_at, expires_at, hard_deadline, state, last_checkpoint_at)
      VALUES (?, 'TASK-000001', ?, ?, 'review', '{}', ?, ?, ?, ?, 'active', ?)`,
      "private-" + i, i, 1000+i, at(-i), at(0), at(60000), at(90000), at(0));
  }
  const board = await (await env.req("GET","/api/v1/board")).json() as {
    first_start_count: number; first_start_ages: [string,number][]; first_starts: {login:string; at:string}[]; tasks: {id:string;holders:string[]}[];
  };
  expect(board).toMatchObject({active_accounts:125,first_start_count:125});
  expect(board.first_starts).toHaveLength(100);
  expect(board.first_start_ages).toEqual(Array.from({length:25},(_,i) => ["worker-"+(101+i),101+i]));
  expect(board.first_starts[0]).toEqual({login:"worker-1",at:at(-1)});
  expect(board.first_starts.at(-1)).toEqual({login:"worker-100",at:at(-100)});
  expect(board.tasks.find(t=>t.id==="TASK-000001")?.holders).toHaveLength(125);
  expect(JSON.stringify(board)).not.toContain("private-");
  run(env.ctx.db, "UPDATE people SET login = 'WORKER-1' WHERE id = 1002");
  run(env.ctx.db, "UPDATE leases SET task = 'TASK-000002' WHERE holder = 1002");
  env.clock.advance(16_000); // Read after the public board cache expires.
  const shared = await (await env.req("GET","/api/v1/board")).json() as typeof board;
  expect(shared).toMatchObject({active_accounts:125,first_start_count:123});
  const names = shared.tasks.flatMap(t => t.holders);
  expect(names).toHaveLength(123);
  expect(names.map(n => n.toLowerCase())).not.toContain("worker-1");
  expect(shared.tasks.find(t => t.id==="TASK-000002")).toMatchObject({active:1,holders:[]});
  expect(shared.tasks.find(t => t.id==="TASK-000001")).toMatchObject({active:124});
  expect(shared.first_start_ages).toEqual(Array.from({length:23},(_,i) => ["worker-"+(103+i),16103+i]));
  expect(shared.first_starts[0]?.login).toBe("worker-3");
  env.clock.advance(60000);
  expect(await (await env.req("GET","/api/v1/board")).json()).toMatchObject({active_accounts:0,first_start_count:0, first_starts:[]});
});

it("withholds ambiguous names across live views until the directory can distinguish them", async () => {
  const env = makeEnv();
  const db = env.ctx.db;
  const now = env.clock.now().toISOString();
  const later = new Date(env.clock.now().getTime()+180000).toISOString();
  await env.signIn(501,"one-owner");
  await env.signIn(502,"inactive");
  run(db, "UPDATE people SET login='ONE-OWNER' WHERE id=502");
  run(db, `INSERT INTO leases (id,task,slot,holder,kind,agent,issued_at,last_heartbeat_at,expires_at,hard_deadline,state,last_checkpoint_at)
    VALUES ('internal-owner','TASK-000001',1,501,'review','{}',?,?,?,?,'active',?)`,now,now,later,later,now);
  run(db, `INSERT INTO notes(lease,task,author,type,content,at,flags)
    VALUES ('internal-owner','TASK-000001',501,'progress','fixture update',?,'[]')`,now);
  async function check(visible:boolean) {
    const board = await (await env.req("GET","/api/v1/board")).json() as {tasks:{id:string}[]};
    expect(board).toMatchObject({active_accounts:1,first_start_count:visible ? 1 : 0,
      first_starts:visible ? [{login:"one-owner",at:now}] : []});
    expect(board.tasks.find(t=>t.id==="TASK-000001")).toMatchObject({active:1,holders:visible ? ["one-owner"] : []});
    const feed = await (await env.req("GET","/api/v1/field-notes")).json();
    expect(feed).toMatchObject({notes:visible ? [{login:"one-owner",text:"fixture update"}] : []});
    env.clock.advance(16000);
  }
  await check(false);
  run(db,"UPDATE people SET login='renamed' WHERE id=502");
  await check(true);
  run(db,"UPDATE people SET login='bad handle' WHERE id=501");
  await check(false);
});

it("follows a public account through a rename and isolates its note window from a busy fleet", async () => {
  const env = makeEnv();
  await env.signIn(41, "original");
  await env.signIn(42, "second");
  const db = env.ctx.db;
  const now = env.clock.now().toISOString();
  const end = new Date(env.clock.now().getTime()+60000).toISOString();
  for (const id of [41,42]) {
    run(db, `INSERT INTO leases (id, task, slot, holder, kind, agent, issued_at, last_heartbeat_at, expires_at, hard_deadline, state, last_checkpoint_at)
      VALUES (?, 'TASK-000001', ?, ?, 'review', '{}', ?, ?, ?, ?, 'active', ?)`,
      "internal-"+id, id, id, now, now, end, end, now);
  }
  const note = (id:number, text:string, flags="[]") => run(db,
    "INSERT INTO notes(lease, task, author, type, content, at, flags) VALUES (?,'TASK-000001',?,'progress',?,?,?)",
    "internal-"+id,id,text,now,flags);
  note(41,"original note");
  note(41,"hidden",'["flag"]');
  for (let i=0;i<120;i++) note(42,"other "+i);
  run(db,"UPDATE people SET login='renamed' WHERE id=41");
  run(db,"UPDATE people SET login='original' WHERE id=42");
  const read = async (id:number) => {
    const response = await env.req("GET","/api/v1/progress/"+id);
    expect(response.headers.get("cache-control")).toBe("public, max-age=15");
    return response.json();
  };
  expect(await read(41)).toEqual({schema:"sphincs-progress/1",generated_at:now,account:41,login:"renamed",
    tasks:["TASK-000001"],notes:[{task:"TASK-000001",type:"progress",login:"renamed",at:now,text:"original note"}]});
  expect(await read(42)).toMatchObject({login:"original",notes:expect.arrayContaining([expect.objectContaining({text:"other 119"})])});
  expect(await read(99)).toMatchObject({account:99,login:null,tasks:[],notes:[]});
  run(db,"UPDATE people SET login='RENAMED' WHERE id=42");
  env.clock.advance(16000);
  expect(await read(41)).toMatchObject({login:null,tasks:[],notes:[]});
  run(db,"UPDATE people SET login='second' WHERE id=42");
  env.clock.advance(45000);
  expect(await read(41)).toMatchObject({login:"renamed",tasks:[],notes:[{text:"original note"}]});
  for (const bad of ["0","41x","041","9007199254740992"])
    expect((await env.req("GET","/api/v1/progress/"+bad)).status).toBe(400);
});

it("counts the automatic assignment pool separately from scheduled, named and paused tasks", async () => {
  const env = makeEnv();
  const db = env.ctx.db;
  const now = env.clock.now().toISOString();
  const later = new Date(env.clock.now().getTime()+30000).toISOString();
  run(db,"UPDATE tasks SET base_state='paused' WHERE id != 'unsolicited-finding'");
  run(db,"UPDATE tasks SET base_state='open', slots=3, available_at=? WHERE id='TASK-000001'",later);
  const read = async () => (await (await env.req("GET","/api/v1/board")).json()) as {
    assignment_capacity:{free:number;uncapped:number}; assignment_slots:[string,number][]; tasks:{id:string;state:string}[];
  };
  const initial = await read();
  expect(initial.tasks.filter(t => t.state === "open").map(t => t.id)).toEqual(["TASK-000001","unsolicited-finding"]);
  expect(initial.assignment_slots).toEqual([]);
  expect(initial.assignment_capacity).toEqual({free:0,uncapped:0});
  env.clock.advance(31000);
  expect(await read()).toMatchObject({assignment_capacity:{free:3,uncapped:0},assignment_slots:[["TASK-000001",3]]});
  run(db,"INSERT INTO controls VALUES ('pause:task:TASK-000001','1','fixture','fixture',?)",now);
  env.clock.advance(16000);
  expect(await read()).toMatchObject({assignment_capacity:{free:0,uncapped:0},assignment_slots:[]});
  run(db,"DELETE FROM controls WHERE scope='pause:task:TASK-000001'");
  run(db,"UPDATE tasks SET slots=0 WHERE id='TASK-000001'");
  env.clock.advance(16000);
  expect(await read()).toMatchObject({assignment_capacity:{free:0,uncapped:1},assignment_slots:[["TASK-000001",0]]});
});

it("reports recent public work separately from verified closing PRs", async () => {
  const env = makeEnv();
  await env.signIn(41,"former");
  await env.signIn(42,"other");
  const db = env.ctx.db;
  const now = env.clock.now().toISOString();
  const task = "TASK-000001";
  const recent = {task,state:"fulfilled",ended_at:now};
  const url = "https://github.com/"+env.ctx.config.contentRepo+"/pull/12";
  run(db,`INSERT INTO leases (id, task, slot, holder, kind, agent, issued_at, last_heartbeat_at,
    expires_at, hard_deadline, state, last_checkpoint_at, ended_at)
    VALUES ('internal', ?, 1, 41, 'review', '{}', ?, ?, ?, ?, 'fulfilled', ?, ?)`,task,now,now,now,now,now,now);
  const read = async () => {
    env.clock.advance(16000);
    const res = await env.req("GET","/api/v1/progress/41");
    const body = await res.json() as {recent_assignment?:unknown};
    expect(body).toMatchObject({account:41,login:null,tasks:[],notes:[]});
    expect(JSON.stringify(body)).not.toContain("internal");
    return body.recent_assignment;
  };
  expect(await read()).toEqual(recent);
  run(db,"INSERT INTO submissions VALUES ('internal',12,?,'hash',?,1,NULL,?)",url,now,now);
  expect(await read()).toEqual(recent);
  run(db,"INSERT INTO prs VALUES (12,42,'open',NULL,'internal',?)",now);
  expect(await read()).toEqual(recent);
  run(db,"UPDATE prs SET author=41,lease='different' WHERE pr=12");
  expect(await read()).toEqual(recent);
  run(db,"UPDATE prs SET lease='internal' WHERE pr=12");
  for (const state of ["open","merged","closed"]) {
    run(db,"UPDATE prs SET state=? WHERE pr=12",state);
    expect(await read()).toEqual({...recent,pull:{number:12,state}});
  }
  run(db,"UPDATE submissions SET pr_url=? WHERE pr=12",url+"3");
  expect(await read()).toEqual(recent);
  run(db,"UPDATE submissions SET pr_url=? WHERE pr=12",url);
  run(db,"INSERT INTO submissions VALUES ('internal',13,?,'hash',?,1,NULL,?)",url+"3",now,now);
  expect(await read()).toEqual(recent);
  run(db,"UPDATE submissions SET closing=0 WHERE pr=13");
  run(db,"INSERT INTO intake VALUES ('FND-000099',12,?,'','','','sec','low',41,'former',?,'redacted',NULL)",url,now);
  expect(await read()).toEqual(recent);
  run(db,"UPDATE intake SET state='merged',author=42 WHERE pr=12");
  expect(await read()).toEqual(recent);
  run(db,"UPDATE intake SET author=41 WHERE pr=12");
  expect(await read()).toEqual({...recent,pull:{number:12,state:"closed"}});
  run(db,"UPDATE submissions SET finding_id='FND-000100' WHERE pr=12");
  expect(await read()).toEqual(recent);
  run(db,"UPDATE tasks SET flagged=1 WHERE id=?",task);
  expect(await read()).toBeUndefined();
  run(db,"UPDATE tasks SET flagged=0 WHERE id=?",task);
  run(db,"UPDATE people SET login='FORMER' WHERE id=42");
  expect(await read()).toBeUndefined();
  run(db,"UPDATE people SET login='other' WHERE id=42");
  for (const state of ["expired","released","revoked"]) {
    run(db,"UPDATE leases SET state=? WHERE id='internal'",state);
    expect(await read()).toEqual(state === "revoked" ? undefined : {...recent,state});
  }
  run(db,"UPDATE leases SET state='released' WHERE id='internal'");
  env.clock.advance(7*86400000);
  expect(await read()).toBeUndefined();
});

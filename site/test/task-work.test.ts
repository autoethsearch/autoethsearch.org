import { expect, it } from "vitest";
import { taskRecords } from "../src/lib/task-work.ts";

const baseline = new Map([["TASK-1","R1"],["TASK-2","R0"]]);
const record = (id:string, type:string, data:Record<string,unknown>, created="2026-12-10") =>
  ({id,type,created,data:{baseline:"R1",...data}});
const task = {task:"TASK-1"};

it("links only direct evidence on the same baseline, newest first", () => {
  const index = taskRecords([
    record("GRV-1","graveyard",{subject:"TASK-1"}),
    record("GRV-2","graveyard",task),
    record("COV-2","coverage",{task:"TASK-2"}),
    record("COV-3","coverage",{targets:["TASK-1"]}),
    record("COV-4","coverage",{...task,baseline:undefined}),
    record("REV-1","review",task),
    record("COV-1","coverage",task,"2026-12-11"),
    record("FND-1","finding",task),
  ],baseline,[{id:"FND-1",source:"repo",state:"contested"}]);
  expect(index.size).toBe(1);
  expect(index.get("TASK-1")?.map(r=>r.node.id)).toEqual(["COV-1","FND-1","GRV-1"]);
  expect(index.get("TASK-1")?.[1]?.finding?.state).toBe("contested");
});

it("does not promote private, withdrawn, missing or intake-only claims to task records", () => {
  const nodes = Array.from({length:6},(_,i)=>record("FND-"+i,"finding",task));
  expect(taskRecords(nodes,baseline,[
    {id:"FND-0",source:"repo",state:"redacted"},
    {id:"FND-1",source:"repo",state:"withdrawn"},
    {id:"FND-2",source:"repo",state:"intake-rejected"},
    {id:"FND-3",source:"intake",state:"accepted"},
    {id:"FND-4",source:"repo",state:"intake"},
  ]).size).toBe(0);
});

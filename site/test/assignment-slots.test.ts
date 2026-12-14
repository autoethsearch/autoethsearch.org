import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";

const script = readFileSync(new URL("../public/js/assignment-slots.js",import.meta.url),"utf8");
const read = runInNewContext(script,{}) as (board:unknown) => Map<string,number> | null | undefined;
const task = {id:"TASK-1",state:"open",slots:5,active:1,fulfilled:1};
const tasks = [task,{...task,id:"TASK-2",slots:0},{...task,id:"TASK-3",state:"paused"},
  {...task,id:"unsolicited-finding",slots:0}];

it("allows dispatcher reservations to reduce free slots, including an empty pool", () => {
  expect(read({tasks})).toBeUndefined();
  const pool = read({tasks,assignment_capacity:{free:2,uncapped:1},assignment_slots:[["TASK-1",2],["TASK-2",0]]});
  expect([...pool!]).toEqual([["TASK-1",2],["TASK-2",0]]);
  expect(read({tasks,assignment_capacity:{free:0,uncapped:0},assignment_slots:[]})?.size).toBe(0);
});

it("rejects partial, conflicting or impossible task counts on both the map and board", () => {
  for (const assignment_slots of [null,[],[null],[["TASK-1",2],["TASK-1",1]],[["TASK-3",3]],
    [["TASK-1",3],["unsolicited-finding",0]],[["TASK-1",3],["TASK-2",0]],[["missing",3]],
    [["TASK-1",1.5],["TASK-2",1.5]],[["TASK-2",3]]]) {
    expect(read({tasks,assignment_capacity:{free:3,uncapped:0},assignment_slots})).toBeNull();
  }
  expect(read({tasks,assignment_capacity:{free:4,uncapped:0},assignment_slots:[["TASK-1",4]]})).toBeNull();
  expect(read({tasks,assignment_capacity:{free:0,uncapped:1},assignment_slots:[["TASK-1",0]]})).toBeNull();
  expect(read({tasks,assignment_capacity:{free:0,uncapped:1},assignment_slots:[["unsolicited-finding",0]]})).toBeNull();
});

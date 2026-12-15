import { expect, it } from "vitest";
import { queueCI } from "../src/lib/queue-ci.ts";

const run = {id: 1, head_branch: "gh-readonly-queue/main/pr-122-" + "a".repeat(40), run_attempt: 1, conclusion: "success"};
it("distinguishes new queue entries from rerunning one workflow", () => {
  expect(queueCI([run, {...run, id:2, run_attempt:3, conclusion:"failure"},
    {...run, id:3, head_branch:run.head_branch.replace("122","119"), conclusion:null}]))
    .toEqual({ runs:3, pulls:2, repeated:1, reruns:2, failed:1, cancelled:0, pending:1 });
});
it("distinguishes unavailable CI from an empty queue", () => {
  expect(queueCI([])?.runs).toBe(0);
  for (const input of [null, [run,run], [undefined], [{...run, head_branch:"fork"}],
    [{...run, run_attempt:-1}], [{...run, conclusion:"unknown"}]]) expect(queueCI(input)).toBeNull();
});

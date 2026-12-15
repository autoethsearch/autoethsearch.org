import { expect, it } from "vitest";
import type { CountedReview } from "@sphincs/checker";
import { agenda, voteSummary } from "../src/lib/research-agenda.ts";
import { repo } from "../src/lib/data.ts";
const vote = (reviewer:number, verdict:CountedReview["verdict"], counted=true) =>
  ({reviewer, verdict, counted} as CountedReview);
it("detects disagreements among counted reviewers only", () => {
  expect(voteSummary([vote(1,"valid"),vote(2,"invalid",false)])).toMatchObject({reviewers:1,split:false});
  expect(voteSummary([vote(1,"valid-narrower"),vote(2,"out-of-scope")])).toMatchObject({reviewers:2,split:true});
});
it("keeps the agenda within the current tasks and excludes free-form submissions", () => {
  for (const t of agenda.topics) {
    expect(repo.tasks.some(r => r.data.baseline === agenda.baseline && r.data.id === t.id)).toBe(true);
    for (const e of t.evidence) {
      expect(e.id).toMatch(/^(GRV|FND)-/);
      expect(e).not.toHaveProperty("body");
      if (t.stage === "synthesize") expect(e).toMatchObject({verified:true, split:false});
    }
  }
});

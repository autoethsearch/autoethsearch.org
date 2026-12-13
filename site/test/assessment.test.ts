import { expect, it } from "vitest";
import { checkAnswer, checkVerifier, questions, type Assessment } from "../src/lib/assessment.ts";

const answer: Assessment = {
  conclusion: "Limited to this model", assumptions: "Ideal permutation", remaining: "Concrete instantiation",
  evidence: ["COV-000001"], review: 123,
};

it("keeps all nine questions and six additional topics separately addressable", () => {
  expect(questions.slice(0, 9).map(q => q.label)).toEqual(["Q1","Q2","Q3","Q4","Q5","Q6","Q7","Q8","Q9"]);
  expect(new Set(questions.map(q => q.id)).size).toBe(15);
  expect(questions[8]?.id).toBe("TASK-000109");
});

it("requires a reviewed conclusion with evidence linked to this question", () => {
  const available = new Set(answer.evidence);
  expect(() => checkAnswer(answer, available)).not.toThrow();
  expect(() => checkAnswer(answer, new Set(["COV-000002"]))).toThrow();
  for (const patch of [{ review: 0 }, { assumptions: " " }, { remaining: "" }, { conclusion: "" }, { evidence: [] }]) {
    expect(() => checkAnswer({ ...answer, ...patch }, available)).toThrow();
  }
});

it("requires Q9, all four implementation assessments and a specific build", () => {
  const entries = new Map(questions.map(q => [q.id, answer]));
  const result = { ...answer, build: "fixture build" };
  expect(() => checkVerifier(result, entries)).not.toThrow();
  expect(() => checkVerifier({ ...result, build: "" }, entries)).toThrow();
  for (const id of ["TASK-000109", "TASK-000112", "TASK-000113", "TASK-000114", "TASK-000115"]) {
    const partial = new Map(entries);
    partial.delete(id);
    expect(() => checkVerifier(result, partial)).toThrow();
  }
});

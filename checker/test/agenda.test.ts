import { expect, it } from "vitest";
import { directions, leads, nextStep, recommendation } from "../src/agenda.ts";

const checked = {id:"GRV-000003", state:"accepted", reviewers:2, split:false, verified:true, path:"graveyard/GRV-000003.md"};
it("assigns all fifteen topics to a specialist and hands synthesis to independent assessment", () => {
  expect(directions).toHaveLength(15);
  expect(new Set(directions.map((_,i) => recommendation(i,"collect").lead)).size).toBe(4);
  expect(recommendation(7,"collect").lead).toBe(leads.formal);
  expect(recommendation(8,"synthesize").lead).toBe(leads.assessment);
  expect(() => recommendation(15,"review")).toThrow();
});
it("routes incomplete checks and disagreements ahead of synthesis even after publication", () => {
  expect(nextStep([],false)).toBe("collect");
  expect(nextStep([checked],false)).toBe("synthesize");
  expect(nextStep([checked],true)).toBe("published");
  expect(nextStep([checked,{...checked, verified:false}],false)).toBe("review");
  expect(nextStep([{...checked, state:"unavailable"}],false)).toBe("check");
  expect(nextStep([{...checked, split:true}],true)).toBe("resolve");
  expect(nextStep([{...checked, state:"reopened"}],true)).toBe("resolve");
});

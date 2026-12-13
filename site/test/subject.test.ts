import { describe, expect, it } from "vitest";
import { aboutSentence, isCore, pinKey, subjectsOf, SUBJECT_KEYS } from "../src/lib/subject.ts";
import { readdirSync } from "node:fs";

describe("leanSPHINCS finding subjects", () => {
  it("covers the pinned R1 review targets", () => {
    const keys = readdirSync(new URL("../../baseline/R1/", import.meta.url))
      .filter(f => f.startsWith("PIN-R1-")).map(f => pinKey(f.replace(/\.md$/, "")));
    expect(keys.sort()).toEqual([...SUBJECT_KEYS].sort());
  });
  it("prefers direct and indirect targets over background references and deduplicates them", () => {
    const result = subjectsOf(["COD-verifier", "PIN-R1-signer", "PIN-R1-evm"], ["PIN-R1-spec"], () => ["PIN-R1-evm"]);
    expect(result).toEqual(["signer", "evm"]);
    expect(aboutSentence(result)).toBe("the Python reference signer and the generated Solidity verifier");
    expect(isCore(result)).toBe(true);
  });
  it("falls back to known pins when a graph target has no source", () => {
    const result = subjectsOf(["CON-unknown"], ["PIN-R1-tooling", "PIN-R1-unknown"], () => []);
    expect(result).toEqual(["tooling"]);
    expect(isCore(result)).toBe(false);
  });
});

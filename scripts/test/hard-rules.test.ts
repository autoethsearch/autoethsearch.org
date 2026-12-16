import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { FIRST_PARTY_REPOS, isFirstPartyRepo } from "../../checker/src/first-party.ts";

it("keeps all leanSPHINCS targets read-only", () => {
  for (const f of ["AGENTS.md", "CONTRIBUTING.md", "GOVERNANCE.md", ".github/PULL_REQUEST_TEMPLATE/research.md", "protocol/protocol.txt"]) {
    expect(readFileSync(f,"utf8"), f).toContain("No writes outside the `autoethsearch/autoethsearch.org` repository");
  }
  expect(FIRST_PARTY_REPOS).toEqual([]);
  expect(isFirstPartyRepo("ethereum/lean-sphincs")).toBe(false);
  expect(readFileSync("protocol/protocol.txt","utf8")).toContain("No live chain");
});

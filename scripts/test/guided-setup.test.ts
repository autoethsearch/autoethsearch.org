import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { sessionForSetup } from "../../site/src/lib/setup.ts";
import { guidedSetup } from "../../site/src/lib/participation.ts";

function protocol(version: string) {
  const file = "/protocol-v" + version + ".txt";
  return readFileSync((existsSync("protocol/versions" + file) ? "protocol/versions" : "protocol/drafts") + file, "utf8");
}

it("keeps the short setup prompt off until the signed protocol permits the complete flow", () => {
  const proposal = protocol("1.2.4");
  expect(guidedSetup(proposal, false)).toBe(false);
  for (const v of ["1.2.2", "1.2.3"]) expect(guidedSetup(protocol(v), true)).toBe(false);
  expect(guidedSetup(proposal, true)).toBe(true);
  for (const required of ["A12.", "4.0  OPTIONAL TOOL SETUP.", "5.9  Repeat Part 5", '11.4 "no-work"']) {
    expect(guidedSetup(proposal.replace(required, ""), true)).toBe(false);
  }
});

it("pins the exact installer and version-specific session client", () => {
  const text = protocol("1.2.4");
  const session = sessionForSetup(readFileSync("scripts/participant/session.py", "utf8"));
  expect(session).toContain('VERSION = "1.2.4"');
  expect(() => sessionForSetup(session)).toThrow();
  for (const [name, content] of [["setup", readFileSync("site/public/install.sh", "utf8")], ["session", session]] as const) {
    const hash = createHash("sha256").update(content).digest("hex");
    expect(text).toContain("https://sphincs.review/swarm/" + name + "-1.2.4.txt");
    expect(text).toContain("literal digest:\n     " + hash + "\n");
  }
  expect(text).toContain("Joining does not grant it.");
  expect(text).toContain("Never install to fix a login failure");
});

import { overclaim } from "../../tests/security-copy.ts";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SITE = join(__dirname, "..");
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
}
const sources = [...files(join(SITE, "src")), ...files(join(SITE, "public", "js"))].map((path) => ({ name: relative(SITE, path).split("\\").join("/"), text: readFileSync(path, "utf8") }));

describe("security claims in site copy", () => {
  it("finds the source files", () => {
    expect(sources.length).toBeGreaterThan(80);
    expect(sources.map((s) => s.name)).toContain("src/layouts/Base.astro");
    expect(sources.map((s) => s.name)).toContain("public/js/theme.js");
  });

  it("keeps claims within the published model", () => {
    expect(sources.filter(s => overclaim.test(s.text)).map(s => s.name)).toEqual([]);
  });

  it("allows technical terms and flags unsupported assurances", () => {
    for (const phrase of ["post-quantum signatures", "PQC", "quantum adversary"]) expect(phrase).not.toMatch(overclaim);
    for (const phrase of ["Quantum-proof", "quantum safe", "provably quantum-resistant", "post elliptic curve cryptography"]) {
      expect(phrase).toMatch(overclaim);
    }
  });
});

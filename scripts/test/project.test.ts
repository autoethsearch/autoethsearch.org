import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { parseFrontMatter } from "../../checker/src/frontmatter.ts";

const read = (file: string) => readFileSync(file, "utf8");

it("keeps the active protocol, versioned copy and public checksums in sync", () => {
  const { protocolVersion } = JSON.parse(read("config/project.json"));
  const text = read("protocol/protocol.txt");
  expect(text).toContain(`Version: ${protocolVersion}\n`);
  const hash = createHash("sha256").update(text).digest("hex");
  for (const file of ["protocol.txt", `versions/protocol-v${protocolVersion}.txt`]) {
    expect(read(`protocol/${file}`)).toBe(text);
    expect(read("protocol/SHA256SUMS").split("\n")).toContain(`${hash}  ${file}`);
  }
  expect(read("README.md")).toContain(hash);
});

it.each([...new Set(["R1", read("baseline/CURRENT").trim()])])("ties %s targets to one upstream revision", baseline => {
  const root = "baseline/" + baseline;
  const pins = readdirSync(root).filter(f => f.startsWith("PIN-")).map(f => parseFrontMatter(read(`${root}/${f}`)).data);
  const [revision] = JSON.parse(read(`${root}/spec-versions.json`)).chain;
  expect(pins.map(p => p.id).sort()).toEqual([...revision.used_by].sort());
  for (const pin of pins) {
    expect(pin.repo).toBe("ethereum/lean-sphincs");
    expect(pin.commit).toBe(revision.commit);
    expect(pin.first_party).not.toBe(true);
  }
  for (const [key, file] of Object.entries({
    spec: "formal/Scheme/Spec.lean", signer: "evm/sphincs.py", evm: "evm/src/LeanSphincs.sol",
    proofs: "formal/Proof/Rpm/Security.lean", model: "formal/SECURITYMODEL.md", tooling: "scripts/check.py",
  })) {
    const paths = pins.find(p => p.key === key)?.paths as Record<string, string>;
    expect(paths[file], file).toMatch(/^[a-f0-9]{40}$/);
  }
});

it("includes the required repository acknowledgement in each PR form", () => {
  const box = "- [ ] No writes outside the `autoethsearch/autoethsearch.org` repository (protocol F4).";
  for (const file of readdirSync("protocol/templates").filter(f => f.endsWith(".md"))) {
    const forms = read(`protocol/templates/${file}`).split("## PR form:").slice(1);
    expect(forms.length, file).toBeGreaterThan(0);
    for (const form of forms) expect(form, file).toContain(box);
  }
});

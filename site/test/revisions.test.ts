import { expect, it } from "vitest";
import { revisionSource, verifierCall, reviewContext, bounds, r1, signatureBytes, signatureParts, upstream, upstreamSource } from "../src/lib/revisions.ts";

it("keeps R1 separate from the 20-byte revision and accounts for every byte in Spec.SIG", () => {
  expect(upstreamSource("formal/Scheme/Spec.lean")).toBe(
    "https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/formal/Scheme/Spec.lean");
  expect(r1.commit).toBe("a6d1db60a25539857124079b45ddc0c08d9fca65");
  expect(signatureParts(r1).map(p => p[1])).toEqual([18,3168,742,742,976]);
  expect(signatureParts(upstream).map(p => p[1])).toEqual([20,3740,904,904,1204]);
  expect(signatureBytes(upstream) - signatureBytes(r1)).toBe(1126);
  expect(verifierCall(r1)).toEqual({signature:5646, padding:18, overhead:196, total:5860});
  expect(verifierCall(upstream)).toEqual({signature:6772, padding:12, overhead:196, total:6980});
  for (const revision of [r1,upstream]) {
    expect(verifierCall(revision).total).toBe(revision.calldata);
    expect(revisionSource(revision, "evm/gas.json")).toContain("/blob/" + revision.commit + "/evm/gas.json");
  }
});

it("uses the Lean request limits and direct SignMode bounds for 27c690a4", () => {
  expect(upstream).toMatchObject({standard:130687, automated:33981680, bits:159, gas:91330, calls:900});
  expect(bounds.map(b => [b.power,b.standard,b.automated])).toEqual([
    [10,154,155], [20,148,151], [30,144,147], [40,140,144],
  ]);
});

it("identifies the review pin separately from the guide in agent context", () => {
  const pin = { id: "PIN-R0-spec", commit: r1.commit };
  const lines = reviewContext(pin);
  expect(lines[0]).toContain(pin.id);
  expect(lines[0]).toContain(pin.commit);
  expect(lines[1]).toContain(upstream.commit);
  expect(lines[1]).toContain("6772-byte signatures");
  expect(lines[2]).toBe("At that upstream revision, Profile.limit in formal/Scheme/Spec.lean allows 130687 standard or 33981680 automated requests per key.");
  expect(reviewContext()).toEqual([]);
  const active = reviewContext({ id:"PIN-R2-spec", commit:upstream.commit }).join(" ");
  expect(active).not.toContain("separate upstream");
  expect(active).toContain("R1 evidence is historical");
  expect(active).toContain("Profile.limit in formal/Scheme/Spec.lean allows 130687 standard or 33981680 automated requests per key");
});

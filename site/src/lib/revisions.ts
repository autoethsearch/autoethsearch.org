// Fixed upstream references for the guide. Review citations still resolve through
// activeBaselinePins in scheme.ts. Never retarget a published assessment here.
export const repository = "https://github.com/ethereum/lean-sphincs";
export const r1 = {
  commit: "a6d1db60a25539857124079b45ddc0c08d9fca65",
  hash: 18, layers: [5, 5, 18], trees: 16, chains: 36, target: 340,
  message: 36, bits: 143, standard: 340000, automated: 32610000,
  calldata: 5860, calls: 812, gas: 82952,
} as const;

// Scheme/Spec.lean, Statements/Security.lean and evm/gas.json at this commit.
export const upstream = {
  commit: "27c690a43fef4df2077002ab50bbbd0fd5c79f49",
  hash: 20, layers: [5, 5, 20], trees: 17, chains: 40, target: 375,
  message: 40, bits: 159, standard: 130687, automated: 33981680,
  calldata: 6980, calls: 900, gas: 91330,
} as const;
export const revisionSource = (revision: typeof r1 | typeof upstream, path: string) =>
  repository + "/blob/" + revision.commit + "/" + path;
export const upstreamSource = (path: string) => revisionSource(upstream, path);

export function reviewContext(pin?: { id: string; commit: string }): string[] {
  if (!pin) return [];
  const active = `The review uses ${pin.id} at ethereum/lean-sphincs commit ${pin.commit} for formal/Scheme/Spec.lean.`;
  if (pin.commit === upstream.commit) return [
    active,
    `Profile.limit in formal/Scheme/Spec.lean allows ${upstream.standard} standard or ${upstream.automated} automated requests per key.`,
    "R1 evidence is historical. Check it against the current pins before relying on it.",
    "",
  ];
  return [
    active,
    `The guide describes a separate upstream revision ${upstream.commit} (${upstream.hash}-byte hashes, ${signatureBytes(upstream)}-byte signatures). Evidence on the review pin does not establish results for this revision.`,
    `At that upstream revision, Profile.limit in formal/Scheme/Spec.lean allows ${upstream.standard} standard or ${upstream.automated} automated requests per key.`,
    "",
  ];
}

// Direct multi-user SignMode statements. No interpolation between user limits.
export const bounds = [
  { power: 10, standard: 154, automated: 155 },
  { power: 20, standard: 148, automated: 151 },
  { power: 30, standard: 144, automated: 147 },
  { power: 40, standard: 140, automated: 144 },
] as const;

// Spec.SIG in both revisions. Each FORS opening has one secret and ten siblings.
export function signatureParts(p: typeof r1 | typeof upstream) {
  return [
    ["Randomizer", p.hash, "Binds the message to the choice of signing positions."],
    ["FORS", p.trees * 11 * p.hash, `Each of ${p.trees} trees supplies a secret value and ten sibling hashes.`],
    ...p.layers.map((height, i) => [
      `Layer ${i + 1} · height ${height}`, 4 + (p.chains + height) * p.hash,
      `A four-byte counter, ${p.chains} WOTS+C chain values and ${height} sibling hashes.`,
    ] as const),
  ] as const;
}
export const signatureBytes = (p: typeof r1 | typeof upstream) =>
  signatureParts(p).reduce((sum, [, bytes]) => sum + bytes, 0);

// Both verifier ABIs encode the signature as a dynamic bytes argument.
export function verifierCall(revision: typeof r1 | typeof upstream) {
  const signature = signatureBytes(revision);
  const padding = (32 - signature % 32) % 32;
  const overhead = 4 + 6 * 32; // selector, five argument words, signature length
  return { signature, padding, overhead, total: overhead + signature + padding };
}

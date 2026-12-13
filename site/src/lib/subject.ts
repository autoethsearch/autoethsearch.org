// Derive the subject from the target's pinned Ethereum sources, falling back to the finding's pins.
export const SUBJECTS = {
  spec: { label: "SPHINCS specification", core: true, about: "the leanSPHINCS specification in Lean" },
  signer: { label: "Reference signer", core: true, about: "the Python reference signer" },
  evm: { label: "EVM verifier", core: true, about: "the generated Solidity verifier" },
  model: { label: "Security model", core: true, about: "the assumptions in the security model" },
  proofs: { label: "Formal proofs", core: true, about: "the Lean security proofs" },
  tooling: { label: "Tooling", core: false, about: "the scripts that check the implementation" },
} as const;
export type SubjectKey = keyof typeof SUBJECTS;
export const SUBJECT_KEYS = Object.keys(SUBJECTS) as SubjectKey[];

/** The key of a baseline pin: the part of its identifier after `PIN-R<n>-` ("PIN-R1-spec" -> "spec"). */
export function pinKey(pinId: string): string | null {
  return /^PIN-R\d+-(.+)$/.exec(pinId)?.[1] ?? null;
}

/** The subject a baseline pin key belongs to, or null for a key this table does not know. */
export function subjectOfPinKey(key: string): SubjectKey | null {
  return Object.hasOwn(SUBJECTS, key) ? key as SubjectKey : null;
}

/**
 * The subjects of a finding, in the order of SUBJECTS. Each target counts: a pin directly, any other node through
 * the pins it cites (`pinsOfNode`). A finding often cites the specification as background while it targets
 * something else, so its own pins are used only when the targets name no pin at all.
 */
export function subjectsOf(targets: readonly string[], ownPins: readonly string[], pinsOfNode: (id: string) => readonly string[]): SubjectKey[] {
  const fromPins = (pins: readonly string[]) => pins.map((p) => pinKey(p)).map((k) => (k === null ? null : subjectOfPinKey(k))).filter((s): s is SubjectKey => s !== null);
  const viaTargets = targets.flatMap((t) => fromPins(pinKey(t) !== null ? [t] : pinsOfNode(t)));
  const found = new Set(viaTargets.length > 0 ? viaTargets : fromPins(ownPins));
  return SUBJECT_KEYS.filter((k) => found.has(k));
}

/** True when at least one subject is SPHINCS itself (specification, reference code, analysis). */
export const isCore = (subjects: readonly SubjectKey[]) => subjects.some((s) => SUBJECTS[s].core);

/** "a, b and c" from the `about` phrases of the subjects. */
export function aboutSentence(subjects: readonly SubjectKey[]): string {
  const parts = subjects.map((s) => SUBJECTS[s].about);
  return new Intl.ListFormat("en").format(parts);
}

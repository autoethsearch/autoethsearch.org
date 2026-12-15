// Reviewed, versioned prompts for the fifteen audit topics in assessment order.
// Data only. Neither this planner nor a participant can publish a conclusion.
export const leads = {
  crypto: "Cryptography",
  formal: "Formal verification",
  solidity: "Solidity",
  integration: "Ethereum integration",
  assessment: "Independent assessment",
} as const;

export const directions = [
  ["integration", "Which signing limits would an Ethereum caller need to enforce outside the scheme?"],
  ["formal", "Which winning conditions in the formal game correspond to the written definition?"],
  ["crypto", "Where does the proof rely on properties of a random permutation?"],
  ["crypto", "Which steps rely on a modelling assumption when moving to Keccak?"],
  ["crypto", "Which parts of the bound depend on the assumed permutation strength?"],
  ["formal", "Do the theorem and its stated work measure count the same operations?"],
  ["formal", "Which assumptions are shared by more than one component proof?"],
  ["formal", "Which theorem dependencies did the pinned build check independently?"],
  ["solidity", "Which shared test vectors cover both the formal and deployed-language specifications?"],
  ["crypto", "Which claims quantify over multiple users and which cover a single key?"],
  ["crypto", "Where does the model specify the type of oracle access available?"],
  ["solidity", "How do the documented input and output contracts compare with the formal specification?"],
  ["solidity", "Which memory invariants are documented and which are mechanically checked?"],
  ["solidity", "Which compiler settings and source revisions identify the reviewed build?"],
  ["integration", "Which checks remain the caller’s responsibility under the documented interface?"],
] as const satisfies readonly (readonly [keyof typeof leads, string])[];

export type Evidence = {
  id: string;
  state: string;
  path: string;
  reviewers: number;
  split: boolean;
  verified: boolean;
};

export function nextStep(items: Evidence[], published: boolean) {
  if (items.some(e => e.split || e.state === "contested" || e.state === "escalated-review" ||
      e.state === "maintainer-decision" || e.state === "reopened")) return "resolve";
  if (items.some(e => e.state === "unavailable")) return "check";
  if (items.some(e => !e.verified)) return "review";
  if (!items.length) return "collect";
  return published ? "published" : "synthesize";
}

export const action = {
  collect: "Collect evidence",
  check: "Check missing review data",
  resolve: "Resolve disagreement",
  review: "Seek independent review",
  synthesize: "Draft an assessment",
  published: "Read the assessment",
} as const;

export function recommendation(index: number, stage: keyof typeof action) {
  const direction = directions[index];
  if (!direction) throw new RangeError("Unknown research topic");
  const [area, focus] = direction;
  const question = {
    collect: focus,
    review: "Which parts of this result can a second reviewer establish from the pinned sources?",
    resolve: "Which assumption or observation would distinguish the competing assessments?",
    check: "Which review records or links are missing from the current snapshot?",
    synthesize: "What do these checks establish, under which assumptions, and what remains open?",
    published: "Has new evidence changed the limits of the published conclusion?",
  }[stage];
  return { area: leads[area], lead: stage === "collect" ? leads[area] : leads.assessment, focus, question };
}

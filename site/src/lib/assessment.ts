import { repo } from "./data.ts";

// Each baseline has its own task identities. The R0 fixture uses the R1 layout.
export function seedTask(baseline: string, number: number) {
  // Reserve two blocks of 100 IDs per revision, for area and question tasks.
  const offset = 200 * Math.max(0, Number(baseline.slice(1)) - 1);
  return "TASK-" + String(number + offset).padStart(6, "0");
}

// A maintainer change with independent review publishes a conclusion.
// A task closing, a model response or an empty findings list can never set one.
export const questionsFor = (baseline: string) => [
  "Suitability for Ethereum transaction signing",
  "Strong unforgeability in the Lean game",
  "Soundness and use of the random permutation model",
  "Evidence for substituting Keccak-f[1600]",
  "Security margin if Keccak weakens",
  "Forgery bound and how the proof counts work",
  "Assumptions about individual components",
  "Axioms and trust outside the Lean kernel",
  "Equivalence of the EVM and Lean verifiers",
  "Many users and signing keys",
  "Quantum adversaries and superposition access",
  "Input and output guarantees",
  "Assembly and memory invariants",
  "Reproducibility of the Solidity build",
  "Responsibilities of the calling application",
].map((title, index) => ({
  title, id: seedTask(baseline, index + 101),
  label: index < 9 ? "Q" + (index + 1) : index < 11 ? "Extension " + (index - 8) : "EVM " + (index - 10),
}));

export const questions = questionsFor(repo.baselineCurrent);

export interface Assessment {
  conclusion: string;
  assumptions: string;
  remaining: string;
  evidence: string[];
  // A merged, independently reviewed synthesis PR in this repository.
  review: number;
}

// Key by TASK ID. The separate verifier conclusion also needs a build identity.
export const answers: ReadonlyMap<string, Assessment> = new Map();
export const verifier: (Assessment & { build: string }) | undefined = undefined;

export function checkAnswer(answer: Assessment, available: Set<string>) {
  if (![answer.conclusion, answer.assumptions, answer.remaining].every(s => s.trim())
      || !Number.isSafeInteger(answer.review) || answer.review < 1
      || !answer.evidence.length || answer.evidence.some(id => !available.has(id))) {
    throw new Error("A conclusion requires a review, matching evidence, assumptions and remaining uncertainties");
  }
}

export function checkVerifier(result: Assessment & { build: string }, entries: ReadonlyMap<string, Assessment>) {
  const relevant = questions.filter(q => q.label === "Q9" || q.label.startsWith("EVM "));
  if (!result.build.trim() || relevant.some(q => !entries.has(q.id))) {
    throw new Error("Verifier assessment requires a build identity and reviews of Q9 and all four EVM topics");
  }
  checkAnswer(result, new Set(relevant.flatMap(q => entries.get(q.id)!.evidence)));
}

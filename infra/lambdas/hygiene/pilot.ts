// Report-only. No decision from this module is a GitHub approval or an enqueue instruction.
import type { PrFile } from "../../../checker/src/pr.ts";
import type { GateDecision } from "./gate.ts";

const duration = 14 * 24 * 60 * 60 * 1000;
const founders = new Set([84518844, 368390932]);
const sha = /^[a-f0-9]{40}$/;
// Enumerate reviewed files, including tests. Adding a new path needs independent review.
// In particular, do not wildcard public scripts, build configuration or prompt generators.
export const pilotFiles = new Set([
  "site/src/components/about/Credits.astro", "site/src/pages/about/index.astro",
  "site/src/pages/sphincs/index.astro", "site/src/pages/assessment.astro",
  "site/src/pages/fleet/index.astro", "site/src/components/ReviewActivity.astro",
  "site/src/styles/home.css", "site/src/styles/fleet.css", "site/src/styles/figure.css",
  "site/src/styles/activity-list.css", "site/src/styles/pages-board.css",
  "site/src/lib/fleet.ts", "site/test/fleet.test.ts", "tests/e2e/fleet.spec.ts",
  "tests/e2e/info-pages.spec.ts", "api/src/board.ts", "api/src/throughput.ts",
  "api/test/board.test.ts", "api/test/throughput.test.ts",
]);

export interface PilotInput {
  start: number;
  now: number;
  repo: number;
  headRepo: number;
  open: boolean;
  ready: boolean;
  author: number;
  roster: boolean;
  activeMember: boolean;
  signer: number | null;
  signedHead: string;
  head: string;
  base: string;
  main: string;
  baseRef: string;
  branch: string;
  commitCount: number;
  changesRequested: boolean;
  held: boolean;
  changedFiles: number;
  files: PrFile[];
  gate: Pick<GateDecision, "reasons" | "summary">;
}

// Boundaries are half-open. An expired start cannot become eligible again on a restart.
export function pilotReport(p: PilotInput) {
  const reasons: string[] = [];
  if (!Number.isSafeInteger(p.start) || p.start <= 0 || !Number.isSafeInteger(p.now)
    || p.now < p.start || p.now >= p.start + duration) reasons.push("outside-window");
  if (p.repo !== 1494257570 || p.headRepo !== p.repo || p.baseRef !== "main"
    || !/^m\/[a-z0-9][a-z0-9-]*$/.test(p.branch)) reasons.push("origin");
  if (!sha.test(p.base) || p.main !== p.base || !sha.test(p.head) || p.head === p.base
    || p.gate.summary.head_sha !== p.head || p.signedHead !== p.head) reasons.push("revision");
  if (!founders.has(p.author) || p.roster !== true || p.activeMember !== true
    || p.signer !== p.author || p.commitCount !== 1) reasons.push("identity");
  if (p.open !== true || p.ready !== true || p.changesRequested !== false || p.held !== false) reasons.push("held");
  if (!p.files.length || p.changedFiles !== p.files.length || new Set(p.files.map(f => f.path)).size !== p.files.length
    || p.files.some(f => !pilotFiles.has(f.path) || f.previous !== undefined || f.status !== "modified"
      || f.tree !== undefined || f.binary !== false || typeof f.bytes !== "number" || !Number.isSafeInteger(f.bytes) || f.bytes < 1)) reasons.push("scope");
  // A real gate evaluation verifies trailers, DCO, path rules, conflicts and schema.
  const gate = p.gate;
  if (gate.summary.status !== "failure" || gate.summary.reasons.length !== 1
    || gate.summary.reasons[0] !== "platform-approval-required" || gate.summary.error_count !== 0 || gate.summary.flag_count !== 0 || gate.reasons.length !== 1
    || gate.reasons[0] !== "platform-approval-required") reasons.push("gate");
  return { mode: "shadow" as const, candidate: !reasons.length, reasons, expires: p.start + duration };
}

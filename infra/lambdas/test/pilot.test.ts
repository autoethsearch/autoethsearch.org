import { expect, it } from "vitest";
import { pilotReport, type PilotInput } from "../hygiene/pilot.ts";

const head = "b".repeat(40), base = "a".repeat(40);
const start = Date.UTC(2026, 11, 14);
const p: PilotInput = {
  start, now: start, repo: 1494257570, headRepo: 1494257570, open: true, ready: true,
  author: 84518844, signer: 84518844, roster: true, activeMember: true, signedHead: head, head,
  base, main: base, baseRef: "main", branch: "m/board", commitCount: 1,
  changesRequested: false, held: false, changedFiles: 1,
  files: [{ path: "api/src/board.ts", binary: false, bytes: 130, status: "modified" }],
  gate: { reasons: ["platform-approval-required"], summary: { head_sha: head, status: "failure",
    reasons: ["platform-approval-required"], error_count: 0, flag_count: 0 } },
};

it("reports both founding maintainers without changing any gate result", () => {
  for (const author of [84518844, 368390932]) {
    expect(pilotReport({ ...p, author, signer: author })).toMatchObject({ mode: "shadow", candidate: true });
    expect(p.gate.summary.status).toBe("failure");
  }
});

it("respects the exact 14-day window and fails closed on unknown identity and stale state", () => {
  const expires = start + 14 * 86400000;
  expect(pilotReport({ ...p, now: expires - 1 }).candidate).toBe(true);
  for (const change of [
    { start: NaN }, { now: start - 1 }, { now: expires }, { repo: 1 }, { headRepo: 23 }, { baseRef: "dev" },
    { branch: "t/TASK-000001/7" }, { author: 123, signer: 123 }, { activeMember: false }, { roster: false },
    { signedHead: base }, { signer: null }, { signer: 368390932 }, { commitCount: 2 }, { main: head },
    { held: true }, { changesRequested: true }, { open: false }, { ready: false }, { changedFiles: 2 },
  ]) expect(pilotReport({ ...p, ...change }).candidate, JSON.stringify(change)).toBe(false);
  expect(pilotReport({ ...p, gate: { ...p.gate, reasons: ["platform-approval-required", "schema"] as typeof p.gate.reasons } }).candidate).toBe(false);
});

it("rejects mixed, removed, renamed, special, incomplete and control paths", () => {
  const file = p.files[0]!;
  for (const path of [".github/workflows/ci.yml", "api/src/auth.ts", "protocol/protocol.txt", "policy/tiers.yaml",
    "governance/maintainers.yaml", "site/public/install.sh", "site/src/lib/data.ts", "bun.lock",
    "infra/lambdas/hygiene/pilot.ts", "tasks/TASK-000001.md", "site/src/styles/../styles/home.css"]) {
    expect(pilotReport({ ...p, files: [file, { ...file, path }], changedFiles: 2 }).reasons).toContain("scope");
  }
  for (const edit of [{ tree: "special" }, { previous: "AGENTS.md" }, { status: "removed" },
    { status: "added" }, { bytes: NaN }, { bytes: Infinity }, { binary: true }, { binary: undefined }] as const) {
    expect(pilotReport({ ...p, files: [{ ...file, ...edit }] }).candidate).toBe(false);
  }
});

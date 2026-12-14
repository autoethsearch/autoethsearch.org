import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { protocolChanges } from "../../site/src/lib/protocol-changes.ts";
import { sessionForSetup } from "../../site/src/lib/setup.ts";

const draft = readFileSync("protocol/drafts/protocol-v1.2.5.txt", "utf8");
const previous = readFileSync("protocol/versions/protocol-v1.2.4.txt", "utf8");

// Test our own POSIX example. Never run instructions extracted from a protocol.
const formula = `next=$(( (now / 3600) * 3600 + offset ))
       if [ "$next" -le "$now" ]; then next=$((next + 3600)); fi`;

it("spreads a simultaneous start across the next hour and skips missed checks", () => {
  expect(draft).toContain(formula);
  const output = execFileSync("sh", ["-c", `
    offset=0
    while [ "$offset" -lt 3600 ]; do
      now=1797247303
      ${formula}
      first=$next
      now=$first
      ${formula}
      second=$next
      now=$((second + 7201))
      ${formula}
      printf '%s %s %s\\n' "$first" "$second" "$next"
      offset=$((offset + 1))
    done
  `], { encoding: "utf8" });
  const expected = Array.from({ length: 3600 }, (_, offset) => {
    const start = 1797247303;
    const first = start + 3600 - ((start - offset) % 3600);
    return `${first} ${first + 3600} ${first + 14400}`;
  });
  expect(output.trim().split("\n")).toEqual(expected);
});

it("limits the proposal to release handling, consent and version references", () => {
  const changes = protocolChanges(previous, draft);
  expect(changes.filter(c => c.from?.trim() !== c.to?.trim()).map(c => c.key)).toEqual([
    "Header", "1.1", "A1", "3.1", "5.1", "5.10", "6.5", "11.4", "Part 13",
  ]);
  expect(draft).toContain("one independent uniform random offset from 0 to 3599 seconds");
  expect(draft).toContain("highest release verified this run, including a pending update");
  expect(draft).toContain("Verify minisign_signature on those bytes with the SAME previously");
  expect(draft).toContain("Switch only between tasks");
  expect(draft).toContain("Never submit under 12.2 on a mismatch");
  expect(draft).toContain("An earlier 5.10 wake checks only the release");
});

it("pins the same installer and changes only the session version guard", () => {
  const source = readFileSync("scripts/participant/session.py", "utf8");
  const session = sessionForSetup(source, "1.2.5");
  expect(session).toEqual(sessionForSetup(source).replace('VERSION = "1.2.4"', 'VERSION = "1.2.5"'));
  for (const [file, bytes] of [
    ["session-1.2.5", session],
    ["setup-1.2.4", readFileSync("site/public/install.sh", "utf8")],
  ] as const) {
    const hash = createHash("sha256").update(bytes).digest("hex");
    expect(draft).toContain("https://sphincs.review/swarm/" + file + ".txt");
    expect(draft).toContain("literal digest:\n     " + hash + "\n");
  }
});

import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { isEnvelope } from "@sphincs/checker";
import { get, run } from "../src/db.ts";
import { issueLease, parseAgent, workPacket } from "../src/leases.ts";
import { requirePerson } from "../src/people.ts";
import type { TaskRow } from "../src/tasks.ts";
import { AGENT, FIXTURE, makeEnv, MIN } from "./helpers.ts";

it("distinguishes empty, absent and omitted evidence without returning raw content or following links", async () => {
  const root = mkdtempSync(join(tmpdir(), "packet-"));
  try {
    cpSync(FIXTURE, root, { recursive: true });
    const { ctx, clock, signIn } = makeEnv({ root });
    const bundle = ctx.repo!.findings[0]!;
    const cap = 64 * 1024;
    writeFileSync(join(root, "empty"), "");
    writeFileSync(join(root, "exact"), "ä".repeat(cap / 2));
    writeFileSync(join(root, "large"), "x".repeat(cap + 1));
    symlinkSync(join(root, "exact"), join(root, "link"));
    bundle.evidence = ["empty", "absent", "exact", "large", "link", "../outside"];
    await signIn(9501, "reviewer");
    clock.advance(16 * MIN);
    const task = get<TaskRow>(ctx.db, "SELECT * FROM tasks WHERE subject = ? AND kind = 'finding-review'", bundle.finding.data.id)!;
    const lease = issueLease(ctx, requirePerson(ctx, 9501), task, parseAgent(AGENT), "issue");
    const packet = () => workPacket(ctx, lease).subject as { finding: { evidence: { content: { content: string } }[] } };
    const { finding } = packet();
    const bytes = readFileSync(join(root, bundle.finding.path));
    expect(finding).toMatchObject({
      subject_blob_sha: createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex"),
      path: bundle.finding.path, review_round: 1,
      evidence: [
        { path: "empty", size_bytes: 0 },
        { path: "absent", omitted: "missing" },
        { path: "exact", size_bytes: cap },
        { path: "large", omitted: "exceeds-packet-cap", cap_bytes: cap, size_bytes: cap + 1 },
        { path: "link", omitted: "unavailable" },
        { path: "../outside", omitted: "unavailable" },
      ],
    });
    expect(finding.evidence[0]).not.toHaveProperty("omitted");
    expect(finding.evidence[2]!.content.content).toContain("ä".repeat(cap / 2));
    expect(finding.evidence[3]!.content.content).not.toContain("xxx");
    expect(finding.evidence.every(e => isEnvelope(e.content) && !("bytes" in e))).toBe(true);
    run(ctx.db, "UPDATE tasks SET subject_round = 2 WHERE id = ?", task.id);
    expect(packet().finding).toMatchObject({ review_round: 2 });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { rememberedSessions } from "../../site/src/lib/participation.ts";

it("pins the distributed helper and gates the feature on the signed protocol", () => {
  const name = "protocol-v1.2.3.txt";
  const dir = existsSync("protocol/versions/" + name) ? "versions" : "drafts";
  const text = readFileSync("protocol/" + dir + "/" + name, "utf8");
  const digest = createHash("sha256").update(readFileSync("scripts/participant/session.py")).digest("hex");
  expect(text).toContain("https://sphincs.review/swarm/session-1.2.3.txt");
  expect(text).toContain("literal digest:\n     " + digest + "\n");
  expect(text).toContain("don't remember");
  expect(rememberedSessions(readFileSync("protocol/versions/protocol-v1.2.2.txt", "utf8"), true)).toBe(false);
  expect(rememberedSessions(text, false)).toBe(false);
  expect(rememberedSessions(text, true)).toBe(true);
});

it("resumes, rotates, locks and revokes sessions in isolated test homes", () => {
  const result = spawnSync("python3", ["-I", "-S", "-B", "scripts/test/device_session.py"], {
    encoding: "utf8", timeout: 15000,
  });
  if (result.error) throw result.error;
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toMatch(/\bOK\s*$/);
});

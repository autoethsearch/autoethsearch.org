import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { ApiSnapshot } from "@sphincs/checker";
import { checkSnapshot } from "../../scripts/ops/live-snapshot.ts";
import { AGENT, makeEnv, REAL_ROOT } from "./helpers.ts";

const project = JSON.parse(readFileSync("config/project.json", "utf8"));

it("boots the actual project and connects device sign-in, a work packet, submission and the site snapshot", async () => {
  const env = makeEnv({ root: REAL_ROOT, config: project });
  const token = await env.signIn(919191, "synthetic-contributor", { contributions: 100 });
  expect(token).toBeTruthy();
  const me = await env.req("GET", "/api/v1/me", { token });
  expect(await me.json()).toMatchObject({ eligible: true });
  const profile = { capability: { tracks: ["general", "cryptography", "engineering"], tools: ["python"] } };
  expect((await env.req("PUT", "/api/v1/me/profile", { token, body: profile })).status).toBe(200);
  const response = await env.req("POST", "/api/v1/leases/next", {
    token, body: { agent: { ...AGENT, protocol_version: project.protocolVersion } },
  });
  const packet = await response.json() as { lease: { id: string }; task: { id: string; baseline: string }; reserved_ids: string[] };
  expect(response.status, JSON.stringify(packet)).toBe(200);
  expect(packet.task.baseline).toEqual(readFileSync("baseline/CURRENT", "utf8").trim());
  const snapshot = await (await env.req("GET", "/api/v1/snapshot")).json() as ApiSnapshot;
  const now = env.clock.now().getTime();
  expect(() => checkSnapshot(snapshot, "https://other.invalid", now)).toThrow(/origin/);
  checkSnapshot(snapshot, project.siteOrigin, now);
  expect(snapshot.tasks.find(t => t.id === packet.task.id)?.active).toBe(1);
  expect(() => checkSnapshot(snapshot, project.siteOrigin, now + 3600000)).toThrow(/Stale/);
  const other = structuredClone(snapshot);
  other.status.protocol.sha256 = "0".repeat(64);
  expect(() => checkSnapshot(other, project.siteOrigin, now)).toThrow(/protocol/);
  snapshot.status.protocol.minisign_signed = false;
  delete snapshot.status.protocol.github_release;
  expect(() => checkSnapshot(snapshot, project.siteOrigin, now)).toThrow(/signed protocol|approval record/i);
  const submission = await env.req("POST", `/api/v1/leases/${packet.lease.id}/submissions`, {
    token, body: { pr: 123, claim: "synthetic", evidence: "synthetic", finding_id: packet.reserved_ids[0], closing: false },
  });
  expect(submission.ok, await submission.text()).toBe(true);
});

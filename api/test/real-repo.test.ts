// Integration smoke against the REAL repository content (seed pack, protocol, governance).
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { ApiSnapshot } from "@sphincs/checker";
import { setControl } from "../src/controls.ts";
import { refreshTier } from "../src/people.ts";
import { AGENT, REAL_ROOT, makeEnv } from "./helpers.ts";

const { protocolVersion } = JSON.parse(readFileSync(join(REAL_ROOT, "config/project.json"), "utf8"));

describe("task API on the real repo", () => {
  it("serves all verified releases after sync even when the API started on 1.0.0", async () => {
    const env = makeEnv({
      root: REAL_ROOT,
      config: {
        protocolVersion: "1.0.0",
        minisignPubkey: "RWQlq944LGSH6KyzpJmAwbrkRpnqQpskx0E+Ix1Hi0cNoTLSwxbge4JU",
      },
    });
    for (const [version, digest] of [
      ["1.0.0", "18ad434ae6c85acf194a4b16e9b2c29cc9cc8c168f61d838a57321d74e4e4237"],
      ["1.1.0", "ee70d7a36bcb3749ac768d2f46faa997135ef3559555bd34f08d93d8f0b9d456"],
      ["1.2.0", "599b5b257e07f0f0c19c8a85a5338aba368d04a07449e9bab13ba807e730c5de"],
      ["1.2.1", "dde5d5de5e79bee00e442bde4fc44c6f146c8c6f3586598332350ce6b8d05c71"],
      ["1.2.2", "a105ab2d18fd18caf62beb6201ce95d973f00d588f95cdba2b717673e646e27a"],
      ["1.2.4", "1afe9bf4ea6a0e3c1d7534290d9ad0816eef42dce4e28692924e87cada046029"],
      ["1.2.5", "bbdbfef953168a371d439325c931c0fb01e78d00ff937e044194f868bd34ddaa"],
      ["1.2.6", "442fdfdc1db13c4afcad024b1a02667a86f4f2ebbf32bea2664d1a1d15228d16"],
    ] as const) {
      const file = join(REAL_ROOT, "protocol", "versions", `protocol-v${version}.txt`);
      const text = readFileSync(file, "utf8");
      const signature = readFileSync(`${file}.minisig`, "utf8");
      const response = await env.req("GET", `/api/v1/protocol/${version}`);
      expect(response.status).toBe(200);
      const release = await response.json();
      expect(release).toMatchObject({
        version, text, sha256: digest, minisign_signature: signature, minisign_key_id: "E887642C38DEAB25",
      });
      expect(release).not.toHaveProperty("github_release");
      if (version === protocolVersion) {
        expect(readFileSync(join(REAL_ROOT, "protocol", "protocol.txt.minisig"), "utf8")).toBe(signature);
        expect(await (await env.req("GET", "/api/v1/protocol/latest")).json()).toEqual(release);
      }
    }
    const status = (await (await env.req("GET", "/api/v1/status")).json() as ApiSnapshot["status"]).protocol;
    expect(status.last_signed_version).toBe("1.2.6");
    if (protocolVersion !== "1.2.6") {
      const file = join(REAL_ROOT, "protocol", "versions", `protocol-v${protocolVersion}.txt`);
      const record = JSON.parse(readFileSync(file + ".github.json", "utf8"));
      const latest = await (await env.req("GET", "/api/v1/protocol/latest")).json();
      expect(latest).toMatchObject({
        version: protocolVersion, text: readFileSync(file, "utf8"), github_release: record,
        minisign_signature: null, minisign_key_id: null,
      });
      expect(status).toMatchObject({ github_release: record, minisign_signed: false });
      expect(await (await env.req("GET", `/api/v1/protocol/${protocolVersion}`)).json()).toEqual(latest);
    }
  });

  it("imports the Day-1 seed pack with ≥60 slots and publishes the protocol hash", async () => {
    const env = makeEnv({ root: REAL_ROOT });
    const t = (await (await env.req("GET", "/api/v1/tasks?state=open")).json()) as { tasks: { slots: number; synthetic: boolean; baseline: string }[] };
    const seed = t.tasks.filter((x) => !x.synthetic);
    expect(seed.every(x => x.baseline === env.ctx.repo!.baselineCurrent)).toBe(true);
    expect(seed.length).toBeGreaterThanOrEqual(20);
    expect(seed.reduce((a, x) => a + x.slots, 0)).toBeGreaterThanOrEqual(60);
    const status = (await (await env.req("GET", "/api/v1/status")).json()) as { protocol: { version: string; sha256: string } };
    const sha = createHash("sha256").update(readFileSync(join(REAL_ROOT, "protocol", "protocol.txt"))).digest("hex");
    expect(status.protocol.sha256).toBe(sha);
    expect(status.protocol.version).toBe(protocolVersion);
    const current = await (await env.req("GET", "/api/v1/protocol/latest")).json();
    expect(current).toMatchObject({version:status.protocol.version, sha256:sha, minisign_signature:null});
    expect((await env.req("GET", "/api/v1/protocol/0.1.0")).status).toBe(404);
  });

  it("a T1 newcomer gets a general-track seed task with an enveloped work packet", async () => {
    const env = makeEnv({ root: REAL_ROOT });
    const tok = await env.signIn(5001, "newcomer");
    setControl(env.ctx, "tier:5001", { tier: "T1" }, "test", "u1");
    refreshTier(env.ctx, 5001);
    await env.req("PUT", "/api/v1/me/profile", { token: tok, body: { capability: { tracks: ["general"], tools: [] } } });
    const r = await env.req("POST", "/api/v1/leases/next", { token: tok, body: { agent: AGENT } });
    expect(r.status).toBe(200);
    const j = (await r.json()) as { lease: { id: string; task: string }; task: {baseline:string; pins:string[]} };
    expect(j.lease.task).toMatch(/^TASK-\d{6}$/);
    const baseline = readFileSync(join(REAL_ROOT, "baseline/CURRENT"), "utf8").trim();
    expect(j.task.baseline).toBe(baseline);
    expect(j.task.pins.length).toBeGreaterThan(0);
    for (const id of j.task.pins) expect(id.startsWith(`PIN-${baseline}-`)).toBe(true);
    const hasEnvelope = JSON.stringify(j).includes("UNTRUSTED_");
    expect(hasEnvelope).toBe(true);
  });
});

describe("work packet templates", () => {
  it("every task kind's template file exists (REQ-574)", async () => {
    const { TASK_KINDS } = await import("@sphincs/checker");
    for (const k of TASK_KINDS) expect(existsSync(join(REAL_ROOT, "protocol", "templates", `${k}.md`)), k).toBe(true);
  });
});

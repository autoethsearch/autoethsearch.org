// The served protocol version is the one its text names (issues 855, 908). Content sync (ADR 0031) moves
// protocol/protocol.txt to a new release while config.protocolVersion keeps its boot value until the API restarts;
// status and the versioned endpoint must never pair one release's name with another release's text or digest.
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { protocolTextVersion } from "../src/snapshot.ts";
import { sha256 } from "../src/util.ts";
import { FIXTURE, makeEnv } from "./helpers.ts";

const text = (v: string) => `SPHINCS.REVIEW AGENT PROTOCOL\nVersion: ${v}\nDate: 2026-12-12\n\nbody of ${v}\n`;

/** A content root whose protocol.txt is release `current`, with per-release copies of `copies`. */
function root(current: string, copies: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "proto-version-"));
  cpSync(FIXTURE, dir, { recursive: true });
  writeFileSync(join(dir, "protocol", "protocol.txt"), text(current));
  mkdirSync(join(dir, "protocol", "versions"), { recursive: true });
  for (const v of copies) writeFileSync(join(dir, "protocol", "versions", `protocol-v${v}.txt`), text(v));
  return dir;
}

type Proto = { version: string; text: string; sha256: string; url: string };
const get = async (env: ReturnType<typeof makeEnv>, path: string) => {
  const r = await env.req("GET", path);
  return { status: r.status, body: (await r.json()) as Proto & { protocol: Proto } };
};

describe("protocol version follows the served text", () => {
  it("reads the Version header", () => {
    expect(protocolTextVersion(text("1.1.0"))).toBe("1.1.0");
    expect(protocolTextVersion("sphincs.review agent protocol\nVersion: 0.1.0 (fixture)\n")).toBeNull();
    expect(protocolTextVersion("no header\n")).toBeNull();
  });

  it("after content sync to a new release, before the API restarts (config still names the old one)", async () => {
    const env = makeEnv({ root: root("1.1.0", ["1.0.0", "1.1.0"]), config: { protocolVersion: "1.0.0" } });
    const status = (await get(env, "/api/v1/status")).body.protocol;
    expect(status).toMatchObject({ version: "1.1.0", sha256: sha256(text("1.1.0")) });
    expect(status.url).toContain("/blob/protocol-v1.1.0/");
    // The previous version's URL keeps serving the previous text.
    const old = (await get(env, "/api/v1/protocol/1.0.0")).body;
    expect(old).toMatchObject({ version: "1.0.0", text: text("1.0.0"), sha256: sha256(text("1.0.0")) });
    expect(old.url).toContain("/blob/protocol-v1.0.0/");
    for (const p of ["/api/v1/protocol/latest", "/api/v1/protocol/1.1.0"]) {
      expect((await get(env, p)).body).toMatchObject({ version: "1.1.0", text: text("1.1.0"), sha256: sha256(text("1.1.0")) });
    }
  });

  it("reports GitHub release evidence separately from minisign across an API content sync", async () => {
    const version = "1.2.7";
    const dir = root(version, [version]);
    const file = `versions/protocol-v${version}.txt`;
    const digest = sha256(text(version));
    const record = { version, pr: 123, approver_id: 84518844, sha256: digest };
    const env = makeEnv({ root: dir, config: { protocolVersion: "1.2.6" } });
    writeFileSync(join(dir, "protocol", "SHA256SUMS"), `${digest}  protocol.txt\n${digest}  ${file}\n`);
    const status = async () => (await get(env, "/api/v1/status")).body.protocol;
    expect(await status()).not.toHaveProperty("github_release");
    writeFileSync(join(dir, "protocol", file + ".github.json"), JSON.stringify(record));
    env.clock.advance(16_000);
    const expected = {
      version, sha256: digest, github_release: record, minisign_key_id: null,
      url: `https://github.com/${env.ctx.config.contentRepo}/blob/main/protocol/${file}`,
    };
    expect(await status()).toMatchObject({ ...expected, minisign_signed: false, last_signed_version: null });
    for (const name of ["latest", version]) {
      const response = await get(env, `/api/v1/protocol/${name}`);
      expect(response.body).toMatchObject({ ...expected, text: text(version), minisign_signature: null });
    }
    writeFileSync(join(dir, "protocol", "protocol.txt"), text(version) + "tampered");
    env.clock.advance(16_000);
    expect(await status()).not.toHaveProperty("github_release");
    expect((await get(env, "/api/v1/protocol/latest")).body).not.toHaveProperty("github_release");
  });

  it("serves protocol.txt under a version name only when its header names that version", async () => {
    // No per-release copies: the new release is reachable by name, the old one is gone rather than mislabelled.
    const env = makeEnv({ root: root("1.1.0", []), config: { protocolVersion: "1.0.0" } });
    expect((await get(env, "/api/v1/protocol/1.1.0")).body).toMatchObject({ version: "1.1.0", text: text("1.1.0") });
    expect((await get(env, "/api/v1/protocol/1.0.0")).status).toBe(404);
  });

  it("a text without a parsable header keeps the configured version", async () => {
    const env = makeEnv({ config: { protocolVersion: "1.0.0" } });
    expect((await get(env, "/api/v1/status")).body.protocol.version).toBe("1.0.0");
    expect((await get(env, "/api/v1/protocol/1.0.0")).status).toBe(200);
    expect((await get(env, "/api/v1/protocol/9.9.9")).status).toBe(404);
  });
});

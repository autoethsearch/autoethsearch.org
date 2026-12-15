import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { githubRelease } from "../src/github-release.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

function fixture(version = "1.2.7", header = `Version: ${version}`) {
  const root = mkdtempSync(join(tmpdir(), "github-release-"));
  roots.push(root);
  mkdirSync(join(root, "protocol/versions"), { recursive: true });
  const put = (path: string, value: string) => writeFileSync(join(root, "protocol", path), value);
  const text = `SPHINCS.REVIEW AGENT PROTOCOL\n${header}\n\nExample\n`;
  const bytes = Buffer.from(text);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const file = `versions/protocol-v${version}.txt`;
  const record = { version, sha256, approver_id: 84518844, pr: 123 };
  const entry = `${sha256}  ${file}\n`;
  const current = `${sha256}  protocol.txt\n`;
  put(file, text);
  put("protocol.txt", text);
  put("SHA256SUMS", current + entry);
  put(file + ".github.json", JSON.stringify(record, null, 2));
  return { put, file, record, current, entry, check: (active = true) => githubRelease(root, version, bytes, active) };
}

it("only accepts canonical versions newer than the signed series", () => {
  for (const v of ["1.2.7", "1.2.10", "1.3.0", "2.0.0"]) {
    const f = fixture(v);
    expect(f.check(), v).toEqual(f.record);
  }
  for (const v of ["1.2.6", "0.99.99", "1.1.99", "1.2.07", "01.3.0", "1.3.0-rc"]) {
    expect(fixture(v).check(), v).toBeNull();
  }
  expect(fixture("1.2.7", "Version: 1.2.8").check()).toBeNull();
  expect(fixture("1.2.7", "Version: 1.2.7\nVersion: 1.2.8").check()).toBeNull();
});

it("requires exactly the owner, positive PR number, version and digest for these bytes", () => {
  const f = fixture();
  for (const change of [{ pr: 0 }, { pr: -1 }, { pr: 1.1 }, { pr: "123" }, { pr: Number.MAX_SAFE_INTEGER + 1 },
    { approver_id: 42 }, { approver_id: "84518844" }, { sha256: "0".repeat(64) }, { version: "1.2.8" }, { extra: 1 }]) {
    f.put(f.file + ".github.json", JSON.stringify({ ...f.record, ...change }));
    expect(f.check()).toBeNull();
  }
  const duplicate = '{"pr":456,' + JSON.stringify(f.record).slice(1);
  for (const malformed of ["", "null", "{}", duplicate]) {
    f.put(f.file + ".github.json", malformed);
    expect(f.check()).toBeNull();
  }
});

it("checks both copies and their unique sums for latest, only the versioned pair for history", () => {
  const f = fixture();
  for (const sums of [f.current, f.entry, f.current + f.entry + f.entry, f.current + f.current + f.entry,
    f.current + f.entry.replace(f.record.sha256, "0".repeat(64)), f.current.replace(f.record.sha256, "0".repeat(64)) + f.entry]) {
    f.put("SHA256SUMS", sums);
    expect(f.check()).toBeNull();
  }
  f.put("SHA256SUMS", f.current + f.entry);
  f.put("protocol.txt", "a newer release");
  expect(f.check()).toBeNull();
  expect(f.check(false)).toEqual(f.record);
  f.put(f.file, "different text");
  expect(f.check(false)).toBeNull();
});

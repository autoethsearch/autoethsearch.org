import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { githubRelease } from "../../checker/src/github-release.ts";

it("rehearses two successive updates without keys, network or edits to previous versions", () => {
  const cwd = mkdtempSync(join(tmpdir(), "protocol-tool-"));
  const file = (path: string) => join(cwd, path);
  const read = (path: string) => readFileSync(file(path), "utf8");
  const run = (...args: string[]) => execFileSync(process.execPath, [resolve("scripts/protocol.mjs"), ...args],
    { cwd, encoding: "utf8", stdio: "pipe" });
  try {
    for (const path of ["protocol", "config/project.json", "README.md", "CONTRIBUTING.md", "api/src/context.ts",
      ".github/PULL_REQUEST_TEMPLATE/research.md", "site/public/install.sh", "scripts/participant"]) {
      cpSync(path, file(path), { recursive: true });
    }
    const before = read("protocol/protocol.txt");
    const version = JSON.parse(read("config/project.json")).protocolVersion;
    const historical = `protocol/versions/protocol-v${version}.txt`;
    const future = Number(version.split(".")[0]) + 1;
    const v = future + ".0.0";
    const path = "protocol/drafts/protocol-v" + v + ".txt";
    for (const invalid of ["../new", "01.2.3", version, "1.1.0", "1.2.3x"]) {
      expect(() => run("draft", invalid)).toThrow();
    }
    expect(() => run("draft", v, "--date", "2027-02-29")).toThrow();
    run("draft", v);
    const draft = read(path);
    expect(() => run("draft", v)).toThrow();
    expect(draft).not.toContain("minisign");
    expect(run("check", v)).toContain("SHA-256");
    expect(() => run("prepare", v, "--pr", "0", "--write")).toThrow();
    expect(run("prepare", v, "--pr", "123")).toContain("Preview only");
    writeFileSync(file(path), draft.replace("approver_id 84518844", "approver_id 1"));
    expect(() => run("prepare", v, "--pr", "123", "--write")).toThrow();
    expect(read("protocol/protocol.txt")).toBe(before);
    writeFileSync(file(path), draft);
    for (const next of [v, future + ".0.1"]) {
      if (next !== v) run("draft", next);
      run("prepare", next, "--pr", "123", "--write");
      const latest = read("protocol/protocol.txt");
      expect(githubRelease(cwd, next, Buffer.from(latest), true)?.pr).toBe(123);
      expect(read("site/public/swarm/session-" + next + ".txt")).toContain('protocol["github_release"]');
      expect(read("site/public/swarm/setup-" + next + ".txt")).not.toContain("minisign");
      expect(read(historical)).toBe(before);
      expect(read("README.md")).toContain("Release PR #123");
    }
  } finally { rmSync(cwd, { force: true, recursive: true }); }
}, 20000);

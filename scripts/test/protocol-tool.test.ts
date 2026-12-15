import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { githubRelease } from "../../checker/src/github-release.ts";

it.each(["generated", "contributed"])("preserves %s helper changes across successive keyless releases", kind => {
  const cwd = mkdtempSync(join(tmpdir(), "protocol-tool-"));
  const file = (path: string) => join(cwd, path);
  const read = (path: string) => readFileSync(file(path), "utf8");
  const run = (...args: string[]) => execFileSync(process.execPath, [resolve("scripts/protocol.mjs"), ...args],
    { cwd, encoding: "utf8", stdio: "pipe" });
  try {
    for (const path of ["protocol", "config/project.json", "README.md", "CONTRIBUTING.md", "api/src/context.ts",
      ".github/PULL_REQUEST_TEMPLATE/research.md", "site/public/install.sh", "site/src/pages/swarm", "scripts/participant"]) {
      cpSync(path, file(path), { recursive: true });
    }
    if (existsSync("site/public/swarm")) cpSync("site/public/swarm", file("site/public/swarm"), { recursive: true });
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
    const source = `scripts/participant/session-${v}.py`;
    const route = `site/src/pages/swarm/session-${v}.txt.ts`;
    const download = `site/public/swarm/session-${v}.txt`;
    const helper = `VERSION = "${v}"
# reviewed helper
release = protocol["github_release"]
`;
    if (kind === "contributed") {
      writeFileSync(file(source), helper);
      expect(() => run("draft", v)).toThrow();
      writeFileSync(file(route), `readFileSync(join(REPO_ROOT, "${source}"), "utf8")`);
      mkdirSync(file("site/public/swarm"), { recursive: true });
      writeFileSync(file(download), "shadow");
      expect(() => run("draft", v)).toThrow();
      rmSync(file(download));
    }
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
      const custom = kind === "contributed" && next === v;
      const session = read(custom ? source : `site/public/swarm/session-${next}.txt`);
      expect(session).toContain('"github_release"');
      expect(session).not.toContain("minisign_signed");
      expect(session).toContain(`VERSION = "${next}"`);
      if (kind === "generated" && version === "1.2.7") {
        expect(session).toBe(read("scripts/participant/session-1.2.7.py").replace(version, next));
      }
      if (kind === "contributed") {
        expect(existsSync(file(download))).toBe(false);
        expect(session).toBe(helper.replace(v, next));
      }
      expect(read("site/public/swarm/setup-" + next + ".txt")).not.toContain("minisign");
      expect(read(historical)).toBe(before);
      expect(read("README.md")).toContain("Release PR #123");
    }
    const last = `site/public/swarm/setup-${future}.0.1.txt`;
    writeFileSync(file(last), read(last) + "# stale pin\n");
    expect(() => run("draft", future + ".0.2")).toThrow();
  } finally { rmSync(cwd, { force: true, recursive: true }); }
}, 20000);

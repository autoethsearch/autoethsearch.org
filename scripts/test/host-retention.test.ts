import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const host = resolve(import.meta.dirname, "../../infra/host");
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "host-retention-"));
  mkdirSync(join(root, "releases"));
  mkdirSync(join(root, "archive/host"), { recursive: true });
  for (const file of ["install.sh", "litestream.yml.tmpl"]) {
    copyFileSync(join(host, file), join(root, "archive/host", file));
  }
  copyFileSync(join(host, "api.env.sample"), join(root, "api.env"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function release(version: string, time = 0) {
  const path = join(root, "releases", version);
  mkdirSync(path);
  utimesSync(path, time, time);
}

// Exercise the real copy, activation and pruning. Stub only privileged host operations.
function activate(version: string) {
  execFileSync("bash", ["-ec", `
    printf '{\\n  "version": "%s"\\n}\\n' "$1" > release.json
    sha256sum release.json > SHA256SUMS
    touch -d @0 .
    id() { echo 0; }
    getent() { :; }
    install() { :; }
    chown() { :; }
    source host/install.sh --no-start
  `, "fixture", version], {
    cwd: join(root, "archive"),
    env: { PATH: process.env.PATH, SPHINCS_PREFIX: root, SPHINCS_ENV_FILE: join(root, "api.env"),
      SPHINCS_SKIP_RESTORE: "1", SPHINCS_SKIP_SYSTEMCTL: "1" },
  });
  expect(readlinkSync(join(root, "current"))).toBe("releases/" + version);
  return readdirSync(join(root, "releases")).sort();
}

it.each(["relative", "absolute"])("keeps the exact %s rollback target even with epoch timestamps", kind => {
  const previous = "releases/z.1";
  symlinkSync(kind === "absolute" ? join(root, previous) : previous, join(root, "current"));
  for (const version of ["z.1", "zX1", "vX2", "staging.tmp"]) release(version);
  release("recent", 2);
  release("older", 1);
  expect(activate("v.2")).toEqual(["older", "recent", "staging.tmp", "v.2", "z.1"]);
});

it("keeps three others on first install and reactivation, then retains the last active version", () => {
  ["one", "two", "three", "four"].forEach((name, i) => release(name, i));
  const kept = ["five", "four", "three", "two"];
  expect(activate("five")).toEqual(kept);
  expect(statSync(join(root, "releases/five")).mtimeMs).toBeGreaterThan(0);
  expect(activate("five")).toEqual(kept);
  expect(activate("six")).toEqual(["five", "four", "six", "three"]);
});

it("ignores an unrelated current target, links, plain files and malformed names", () => {
  symlinkSync("/elsewhere/one", join(root, "current"));
  for (const [i, version] of ["one", "two", "three", "four", "bad\nname"].entries()) release(version, i);
  symlinkSync("four", join(root, "releases/link"));
  copyFileSync(join(root, "api.env"), join(root, "releases/note"));
  expect(activate("five")).toEqual(["bad\nname", "five", "four", "link", "note", "three", "two"]);
});

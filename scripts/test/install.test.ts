import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const installer = readFileSync("site/public/install.sh", "utf8");

// The installer gets an isolated PATH. No real sudo, package manager, network,
// account or OS release file can be reached by the simulated commands.
function run(env: Record<string, string> = {}, args: string[] = [], input = installer) {
  const dir = mkdtempSync(join(tmpdir(), "installer-"));
  function stub(name: string, body: string) {
    writeFileSync(join(dir, name), "#!/bin/sh\nset -eu\n" + body + "\n", { mode: 0o755 });
  }
  try {
    for (const name of ["grep", "tr", "awk"]) symlinkSync("/usr/bin/" + name, join(dir, name));
    writeFileSync(join(dir, "calls"), "");
    stub("uname", 'echo "$OS"');
    stub("sed", 'echo "$DISTRO"');
    stub("id", 'echo "${USER_ID:-1000}"');
    if (env.PROFILE) {
      mkdirSync(join(dir, ".nix-profile"));
      writeFileSync(join(dir, ".nix-profile", env.PROFILE), "");
    }
    stub("nix-instantiate", 'exit "${NO_CHANNEL:-0}"');
    stub("nix", 'echo "nix $*" >>calls; : >ready');
    stub("nix-env", 'echo "nix-env $*" >>calls; : >ready');
    stub("python3", env.NO_PYTHON ? "test -f ready" : "exit 0");
    stub("git", 'test "$*" = --version');
    if (!env.NO_MINISIGN) stub("minisign", "exit 0");
    stub("gh", `[ "$*" = 'auth status --help' ] || { echo "unexpected gh $*" >>calls; exit 1; }
if [ -f ready ] || [ "$READY" = 1 ]; then echo "  -a, --active[=true|false]"; fi`);
    stub("apt-cache", 'echo "Candidate: $CANDIDATE"');
    stub("dpkg", 'if [ "$1" = --print-architecture ]; then echo "$ARCH"; else test "$*" = "--compare-versions 2.90.0 ge 2.57.0"; fi');
    stub("mktemp", 'pwd');
    stub("rm", 'echo "cleanup" >>calls');
    stub("sha256sum", 'echo "$DIGEST  $1"');
    stub("curl", 'echo "curl $*" >>calls; exit "$CURL_EXIT"');
    stub("sudo", 'echo "sudo $*" >>calls; if [ "$*" != "apt-get update" ] && [ "$STALE" = 0 ]; then : >ready; fi');
    if (!env.NO_BREW) stub("brew", 'echo "brew $*" >>calls; : >ready');
    const result = spawnSync("/bin/sh", ["-s", "--", ...args], {
      cwd: dir, input, encoding: "utf8", timeout: 5000,
      env: { PATH: dir, HOME: dir, DISTRO: "ubuntu", OS: "Linux", READY: "0", STALE: "0", CANDIDATE: "2.46.0",
        ARCH: "amd64", CURL_EXIT: "0", DIGEST: "incorrect", ...env },
    });
    if (result.error) throw result.error;
    return { status: result.status, message: result.stdout + result.stderr, calls: readFileSync(join(dir, "calls"), "utf8") };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

it("does nothing for an already compatible CLI and never needs sign-in", () => {
  expect(run({ READY: "1" })).toMatchObject({ status: 0, calls: "" });
  expect(run({}, ["--check"])).toMatchObject({ status: 1, calls: "" });
  expect(run({}, ["--unknown"])).toMatchObject({ status: 1, calls: "" });
  expect(run({ DISTRO: "unsupported" })).toMatchObject({ status: 1, calls: "" });
});

it.each([
  ["macos", "brew upgrade python"],
  ["debian", "apt-get install -y --no-remove python3"],
  ["ubuntu", "apt-get install -y --no-remove python3"],
  ["arch", "pacman -S --needed --noconfirm python"],
  ["omarchy", "pacman -S --needed --noconfirm python"],
  ["alpine", "apk add --upgrade python3"],
  ["fedora", "dnf install -y python3"],
  ["nixos", "nix-env -f <nixpkgs> -iA python3"],
])("checks Python without touching user packages on %s", (system, install) => {
  const env = { OS: system === "macos" ? "Darwin" : "Linux", DISTRO: system, READY: "1", NO_PYTHON: "1" };
  expect(run(env, ["--check"])).toMatchObject({ status: 1, calls: "" });
  const result = run(env);
  expect(result.status, result.message).toBe(0);
  expect(result.calls).toContain(install + "\n");
  expect(result.calls).not.toContain(" gh");
});

it("does not start package installation on a truncated pipe", () => {
  const r = run({}, [], installer.slice(0, installer.lastIndexOf("exit 0")));
  expect(r.status).not.toBe(0);
  expect(r.calls).toBe("");
});

it.each([
  ["amd64", "eef63efde703127117947baa68b4b21d29b3959a839a5ff131bcbad5e1967ba2"],
  ["arm64", "5bfb8243c06d2ae01f7370ebe8d04cac4ff76c46e9b0348e57489eb4415151c5"],
])("upgrades old Ubuntu gh using the verified %s release package", (arch, digest) => {
  const r = run({ ARCH: arch, DIGEST: digest });
  expect(r.status, r.message).toBe(0);
  expect(r.calls).toContain("https://github.com/cli/cli/releases/download/v2.107.0/gh_2.107.0_linux_" + arch + ".deb");
  expect(r.calls).toContain("sudo apt-get install -y --no-remove /");
  expect(r.calls).toContain("cleanup");
});

it("stops before installing an unverified, unavailable or unsupported package", () => {
  const cases: Record<string, string>[] = [{ DIGEST: "bad" }, { CURL_EXIT: "22" }, { ARCH: "unknown" }];
  for (const env of cases) {
    const r = run(env);
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain("apt-get install");
  }
});

it("uses native packages when available and skips compatible tools", () => {
  expect(run({ CANDIDATE: "2.90.0" }).calls).toBe("sudo apt-get update\nsudo apt-get install -y --no-remove gh\n");
  // Simulate APT returning success without actually installing minisign.
  const failed = run({ READY: "1", NO_MINISIGN: "1" });
  expect(failed.calls).toBe("sudo apt-get update\nsudo apt-get install -y --no-remove minisign\n");
  expect(failed.status).toBe(1);
});

it("uses the matching package manager and checks the updated PATH", () => {
  expect(run({ OS: "Darwin" }).calls).toContain("brew upgrade gh");
  expect(run({ OS: "Darwin", NO_BREW: "1" })).toMatchObject({ status: 1, calls: "" });
  expect(run({ DISTRO: "arch" }).calls).toContain("pacman -S --needed --noconfirm github-cli");
  expect(run({ DISTRO: "omarchy" }).calls).toContain("pacman -S --needed --noconfirm github-cli");
  expect(run({ DISTRO: "alpine" }).calls).toContain("apk add --upgrade github-cli");
  expect(run({ DISTRO: "fedora" }).calls).toContain("dnf install -y gh");
  expect(run({ DISTRO: "fedora", STALE: "1" })).toMatchObject({ status: 1, message: expect.stringContaining("PATH") });
});

it("keeps NixOS package changes in the user's profile without mixing formats", () => {
  const nix = { DISTRO: "nixos" };
  expect(run(nix)).toMatchObject({ status: 0, calls: "nix-env -f <nixpkgs> -iA gh\n" });
  expect(run({ ...nix, PROFILE: "manifest.json" })).toMatchObject({ status: 0, calls: "nix profile install nixpkgs#gh\n" });
  expect(run({ ...nix, PROFILE: "manifest.nix", NO_CHANNEL: "1" }).calls).toBe("nix-env -f <nixpkgs> -iA gh\n");
  expect(run({ ...nix, NO_CHANNEL: "1" }).calls).toBe("nix profile install nixpkgs#gh\n");
  expect(run({ ...nix, USER_ID: "0" })).toMatchObject({ status: 1, calls: "" });
});

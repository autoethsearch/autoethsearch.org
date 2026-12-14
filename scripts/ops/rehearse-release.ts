// Offline exercise only. Never read a release, a supplied path, or a real signing key.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { minisignVerify } from "../../checker/src/minisign.ts";

if (process.argv.length !== 2) throw new Error("This exercise accepts no arguments");
const dir = mkdtempSync(join(tmpdir(), "sphincs-rehearsal-"));
const path = (name: string) => join(dir, name);
const read = (name: string) => readFileSync(path(name), "utf8");
const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
function raw(command: string, ...args: string[]) {
  return execFileSync(command, args, { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
function run(command: string, ...args: string[]) { return raw(command, ...args).trim(); }
function gitRaw(...args: string[]) {
  return raw("git", "-c", "core.hooksPath=/dev/null", "-c", "user.name=Rehearsal", "-c", "user.email=test@example.invalid",
    "-c", "gpg.format=ssh", "-c", "user.signingkey=" + path("tag-key"),
    "-c", "gpg.ssh.allowedSignersFile=" + path("allowed"), ...args);
}

function git(...args: string[]) { return gitRaw(...args).trim(); }

try {
  const name = "fixture-v0.0.0.txt", tag = "rehearsal-v0.0.0";
  const bytes = "Offline synthetic fixture. No participant instructions.\n";
  const hash = (s: string) => createHash("sha256").update(s).digest("hex");
  const comment = "file:" + name + " version:0.0.0 sha256:" + hash(bytes);
  const generate = (id: string) => run("minisign", "-G", "-W", "-E", "-s", id + ".key", "-p", id + ".pub");
  generate("fixture");
  generate("other");
  const pub = (id: string) => read(id + ".pub").trim().split("\n").at(-1)!;
  writeFileSync(path(name), bytes);
  function signOnce() {
    const input = read(name);
    assert.equal(input, bytes, "unexpected input");
    const reservation = path(tag + ".digest");
    try {
      writeFileSync(reservation, hash(input), { flag: "wx" });
      run("minisign", "-S", "-s", "fixture.key", "-m", name, "-x", "signature", "-t", comment);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      assert.equal(read(tag + ".digest"), hash(input), "version already used");
    }
    run("minisign", "-V", "-p", "fixture.pub", "-m", name, "-x", "signature");
    const signature = read("signature");
    const result = minisignVerify(input, signature, pub("fixture"));
    assert.ok(result.ok);
    assert.equal(result.trustedComment, comment);
    return signature;
  }
  const signature = signOnce();
  assert.equal(signOnce(), signature);
  assert.equal(minisignVerify(bytes + "x", signature, pub("fixture")).ok, false);
  assert.equal(minisignVerify(bytes, signature.replace("version:0.0.0", "version:1.0.0"), pub("fixture")).ok, false);
  assert.equal(minisignVerify(bytes, signature, pub("other")).ok, false);
  writeFileSync(path(tag + ".digest"), hash("other"));
  assert.throws(signOnce, /version already used/);
  writeFileSync(path(tag + ".digest"), hash(bytes));

  run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", "tag-key");
  writeFileSync(path("allowed"), 'rehearsal namespaces="git" ' + read("tag-key.pub"));
  git("init", "--quiet", "--template=");
  git("add", "--", name, "signature");
  git("commit", "-q", "-m", "Synthetic rehearsal");
  const target = git("rev-parse", "HEAD");
  git("tag", "-s", "-m", comment, tag, target);
  function verify(expected: string) {
    git("verify-tag", tag);
    assert.equal(git("rev-parse", tag + "^{commit}"), expected, "wrong target");
    assert.equal(git("tag", "-l", tag, "--format=%(subject)"), comment);
    assert.equal(gitRaw("show", tag + ":" + name), bytes);
    assert.equal(gitRaw("show", tag + ":signature"), signature);
  }
  verify(target);
  git("commit", "--allow-empty", "-q", "-m", "Unrelated");
  assert.throws(() => verify(git("rev-parse", "HEAD")), /wrong target/);
  assert.equal(git("remote"), "");
  console.log("Offline rehearsal passed. Verified synthetic signature, retry, rejection cases and signed tag.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

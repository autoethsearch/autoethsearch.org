// scripts/ops/upstream-drift.ts with a stubbed gh (no GitHub). Fixture repo in a temp dir.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { MAIN_PIN_KEYS } from "../../checker/src/pins.ts";
import { assertReadOnly, buildReport, type DriftReport, type GhRunner, main, matchesPinPath, ReadOnlyViolation, realGh, writeReport } from "../ops/upstream-drift.ts";

const writeReportTo = (root: string, r: DriftReport) => writeReport(r, join(root, "out")).md;

const SPEC = "a".repeat(40);
const SPEC_HEAD = "b".repeat(40);
const DRAFT = "c".repeat(40);
const LEAN = "d".repeat(40);
const roots: string[] = [];
afterAll(() => {
  for (const d of roots) rmSync(d, { recursive: true, force: true });
});

function pinFile(id: string, fm: Record<string, string>, paths: Record<string, string>): string {
  const lines = ["---", `id: "${id}"`, `type: "baseline-pin"`];
  for (const [k, v] of Object.entries(fm)) lines.push(`${k}: "${v}"`);
  lines.push("paths:");
  for (const [k, v] of Object.entries(paths)) lines.push(`  "${k}": "${v}"`);
  lines.push("---", "", `# ${id}`, "");
  return lines.join("\n");
}

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "drift-"));
  roots.push(root);
  mkdirSync(join(root, "baseline", "R9"), { recursive: true });
  writeFileSync(join(root, "baseline", "CURRENT"), "R9\n");
  const d = join(root, "baseline", "R9");
  writeFileSync(join(d, "PIN-R9-spec.md"), pinFile("PIN-R9-spec", { repo: "ethereum/lean-sphincs", commit: SPEC, branch: "main" }, { "formal/Scheme/Spec.lean": "1".repeat(40), "impl/meta/*.py": "unverified" }));
  writeFileSync(join(d, "PIN-R9-spec-pr.md"), pinFile("PIN-R9-spec-pr", { repo: "example/source", commit: DRAFT, branch: "sphincs-spec", upstream_pr: "example/other PR 1234" }, { "spec-XXXX.md": "2".repeat(40) }));
  // No branch: falls back to the default branch.
  writeFileSync(join(d, "PIN-R9-verifier.md"), pinFile("PIN-R9-verifier", { repo: "example/proof-fork", commit: LEAN, upstream_pr: "example/proof PR 1" }, { "lean/": "unverified" }));
  return root;
}

interface World {
  specHead?: string;
  specFiles?: string[];
  draftPrHead?: string;
  leanMerged?: boolean;
}

/** Stub runner: answers GET paths from a small world model and records every call. */
function stub(w: World = {}): { gh: GhRunner; calls: string[][] } {
  const calls: string[][] = [];
  const gh: GhRunner = (args) => {
    assertReadOnly(args);
    calls.push(args);
    const path = args[args.length - 1] as string;
    const ok = (o: unknown) => JSON.stringify(o);
    if (path === "repos/example/proof-fork") return ok({ default_branch: "lean-formalization" });
    if (path === "repos/ethereum/lean-sphincs/commits/main") return ok({ sha: w.specHead ?? SPEC });
    if (path === "repos/example/source/commits/sphincs-spec") return ok({ sha: DRAFT });
    if (path === "repos/example/proof-fork/commits/lean-formalization") return ok({ sha: LEAN });
    if (path === `repos/ethereum/lean-sphincs/compare/${SPEC}...${w.specHead}`) {
      return ok({ status: "ahead", ahead_by: 3, behind_by: 0, files: (w.specFiles ?? []).map((filename) => ({ filename })) });
    }
    if (path === "repos/example/other/pulls/1234") return ok({ state: "open", merged: false, head: { sha: w.draftPrHead ?? DRAFT } });
    if (path === "repos/example/proof/pulls/1") return ok({ state: w.leanMerged ? "closed" : "open", merged: Boolean(w.leanMerged), head: { sha: LEAN } });
    throw new Error(`stub: unexpected ${path}`);
  };
  return { gh, calls };
}

describe("upstream drift check", () => {
  it("reports no drift when every head equals its pin", () => {
    const root = fixture();
    const { gh, calls } = stub();
    const out = join(root, "out");
    const logs: string[] = [];
    expect(main(["--root", root, "--out", out, "--date", "2026-12-11"], gh, (s) => logs.push(s))).toBe(0);
    const r = JSON.parse(readFileSync(join(out, "2026-12-11.json"), "utf8"));
    expect(r.baseline).toBe("R9");
    expect(r.drift).toBe(0);
    expect(r.pins.map((p: { pin: string }) => p.pin)).toEqual(["PIN-R9-spec-pr", "PIN-R9-spec", "PIN-R9-verifier"]);
    expect(r.pins[2].branch).toBe("lean-formalization");
    expect(readFileSync(join(out, "2026-12-11.md"), "utf8")).toContain("Drifted: 0.");
    // Every call is a GET `gh api`.
    for (const c of calls) expect(c.slice(0, 3)).toEqual(["api", "-X", "GET"]);
  });

  it("flags normative and pinned-path changes, and fingerprint changes as immediate", () => {
    const root = fixture();
    const { gh } = stub({ specHead: SPEC_HEAD, specFiles: ["formal/Scheme/Spec.lean", "README.md", "impl/meta/common.py", "vectors/signatures_valid.csv.fp"] });
    const r = buildReport(root, gh, "2026-12-11");
    const spec = r.pins.find((p) => p.pin === "PIN-R9-spec")!;
    expect(spec.status).toBe("ahead");
    expect(spec.ahead_by).toBe(3);
    expect(spec.files_touched).toBe(4);
    expect(spec.normative_changed).toEqual(["formal/Scheme/Spec.lean"]);
    expect(spec.pinned_paths_changed).toEqual(["formal/Scheme/Spec.lean", "impl/meta/common.py"]);
    expect(spec.fingerprint_changed).toBe(true);
    expect(spec.immediate).toBe(true);
    expect(r.drift).toBe(1);
  });

  it("a non-normative move is drift but not immediate", () => {
    const root = fixture();
    const { gh } = stub({ specHead: SPEC_HEAD, specFiles: ["README.md"] });
    const spec = buildReport(root, gh, "2026-12-11").pins.find((p) => p.pin === "PIN-R9-spec")!;
    expect(spec.drift).toBe(true);
    expect(spec.immediate).toBe(false);
    expect(spec.normative_changed).toEqual([]);
  });

  it("flags a moved DRAFT PR head as an immediate trigger (exit 2)", () => {
    const root = fixture();
    const { gh } = stub({ draftPrHead: "e".repeat(40) });
    const out = join(root, "out");
    expect(main(["--root", root, "--out", out, "--date", "2026-12-12"], gh, () => {})).toBe(2);
    const r = JSON.parse(readFileSync(join(out, "2026-12-12.json"), "utf8"));
    const pr = r.pins.find((p: { pin: string }) => p.pin === "PIN-R9-spec-pr");
    expect(pr.pr).toMatchObject({ ref: "example/other PR 1234", state: "open", head_moved: true });
    expect(pr.immediate).toBe(true);
    expect(readFileSync(join(out, "2026-12-12.md"), "utf8")).toContain("**immediate**");
  });

  it("flags a merged Lean PR", () => {
    const root = fixture();
    const { gh } = stub({ leanMerged: true });
    const lean = buildReport(root, gh, "2026-12-11").pins.find((p) => p.pin === "PIN-R9-verifier")!;
    expect(lean.pr).toMatchObject({ state: "merged", merged: true, head_moved: false });
    expect(lean.drift).toBe(true);
    expect(lean.immediate).toBe(true);
  });

  it("records a per-pin error and exits 1, still writing the report", () => {
    const root = fixture();
    const { gh: base } = stub();
    const gh: GhRunner = (a) => {
      if (String(a[a.length - 1]).startsWith("repos/example/source/")) throw new Error("HTTP 404");
      return base(a);
    };
    const out = join(root, "out");
    expect(main(["--root", root, "--out", out, "--date", "2026-12-11"], gh, () => {})).toBe(1);
    const r = JSON.parse(readFileSync(join(out, "2026-12-11.json"), "utf8"));
    expect(r.pins.find((p: { pin: string }) => p.pin === "PIN-R9-spec-pr").error).toContain("HTTP 404");
  });

  it("accepts only the `owner/name PR <n>` form for upstream_pr (protocol F5)", () => {
    const root = fixture();
    const f = join(root, "baseline", "R9", "PIN-R9-spec-pr.md");
    writeFileSync(f, readFileSync(f, "utf8").replace("example/other PR 1234", ["example/other", "1234"].join(String.fromCharCode(35))));
    const r = buildReport(root, stub().gh, "2026-12-11");
    expect(r.pins.find((p) => p.pin === "PIN-R9-spec-pr")!.error).toContain("owner/name PR <n>");
    const md = readFileSync(writeReportTo(root, r), "utf8");
    expect(md).not.toMatch(/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+/);
  });

  it("never prints owner/repo#N in a report", () => {
    const root = fixture();
    const r = buildReport(root, stub({ draftPrHead: "e".repeat(40), leanMerged: true }).gh, "2026-12-11");
    const md = readFileSync(writeReportTo(root, r), "utf8");
    expect(md).toContain("`example/other PR 1234`");
    expect(md).not.toMatch(/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+/);
    expect(JSON.stringify(r)).not.toMatch(/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+/);
  });

  it("matches pin path keys exactly, by directory and by simple glob", () => {
    expect(matchesPinPath("formal/Scheme/Spec.lean", "formal/Scheme/Spec.lean")).toBe(true);
    expect(matchesPinPath("lean/", "lean/A/B.lean")).toBe(true);
    expect(matchesPinPath("impl/meta/*.py", "impl/meta/x.py")).toBe(true);
    expect(matchesPinPath("impl/meta/*.py", "impl/meta/sub/x.py")).toBe(false);
  });
});

describe("read-only guard (protocol F4)", () => {
  it.each([
    [["pr", "create"]],
    [["issue", "comment", "1"]],
    [["api", "-X", "POST", "repos/a/b/issues"]],
    [["api", "--method", "PATCH", "repos/a/b"]],
    [["api", "--method=DELETE", "repos/a/b"]],
    [["api", "-XPUT", "repos/a/b"]],
    [["api", "repos/a/b/issues", "-f", "title=x"]],
    [["api", "repos/a/b/issues", "-F", "body=@x"]],
    [["api", "repos/a/b/issues", "--raw-field", "x=y"]],
    [["api", "repos/a/b/issues", "--input", "x.json"]],
    [["api", "graphql"]],
  ])("refuses gh %j", (args) => {
    expect(() => assertReadOnly(args)).toThrow(ReadOnlyViolation);
  });

  it("allows GET gh api", () => {
    expect(() => assertReadOnly(["api", "-X", "GET", "repos/a/b"])).not.toThrow();
    expect(() => assertReadOnly(["api", "repos/a/b", "--jq", ".default_branch"])).not.toThrow();
  });

  it("the real runner never execs gh for a write (stub gh on PATH logs calls)", () => {
    const dir = mkdtempSync(join(tmpdir(), "drift-gh-"));
    roots.push(dir);
    const log = join(dir, "calls.log");
    writeFileSync(join(dir, "gh"), `#!/usr/bin/env bash\necho "$@" >> "${log}"\necho '{"sha":"${SPEC}"}'\n`);
    chmodSync(join(dir, "gh"), 0o755);
    const old = process.env.PATH;
    process.env.PATH = `${dir}:${old}`;
    try {
      expect(() => realGh(["api", "-X", "POST", "repos/a/b/issues"])).toThrow(ReadOnlyViolation);
      expect(existsSync(log)).toBe(false);
      expect(JSON.parse(realGh(["api", "-X", "GET", "repos/a/b/commits/main"])).sha).toBe(SPEC);
      expect(readFileSync(log, "utf8").trim()).toBe("api -X GET repos/a/b/commits/main");
    } finally {
      process.env.PATH = old;
    }
  });
});

describe("scheduled upstream main check", () => {
  function complete() {
    const root = mkdtempSync(join(tmpdir(), "drift-main-"));
    roots.push(root);
    mkdirSync(join(root, "baseline", "R9"), {recursive:true});
    writeFileSync(join(root, "baseline", "CURRENT"), "R9\n");
    for (const key of MAIN_PIN_KEYS) {
      const id = "PIN-R9-" + key;
      writeFileSync(join(root,"baseline","R9",id+".md"), pinFile(id, {key, baseline:"R9", repo:"ethereum/lean-sphincs",
        commit:SPEC, spec_commit:SPEC, branch:"main"}, {}));
    }
    return root;
  }
  const args = (root: string) => ["--root", root, "--check-main"];
  const response = (sha: string) => JSON.stringify({ ref: "refs/heads/main", object: { type: "commit", sha } });

  it("uses one fixed GET for all active upstream pins, detects any changed pin and writes nothing", () => {
    const root = complete();
    const path = join(root, "baseline", "R9", "PIN-R9-model.md");
    const calls: string[][] = [];
    const read: GhRunner = argv => { calls.push(argv); return response(SPEC); };
    const log: string[] = [];
    const before = readFileSync(join(root, "baseline", "CURRENT"), "utf8");
    expect(main(args(root), read, line => log.push(line))).toBe(0);
    const pin = pinFile("PIN-R9-model", { key:"model",baseline:"R9",spec_commit:DRAFT,repo: "ethereum/lean-sphincs", commit: DRAFT, branch: "main" }, {});
    writeFileSync(path, pin);
    expect(main(args(root), read, line => log.push(line))).toBe(1);
    const get = ["api", "-X", "GET", "repos/ethereum/lean-sphincs/git/ref/heads/main"];
    expect(calls).toEqual([get]);
    expect(log.at(-1)).toContain("::error");
    expect(log.at(-1)).toContain("unavailable");
    expect(readFileSync(path, "utf8")).toBe(pin);
    expect(readFileSync(join(root, "baseline", "CURRENT"), "utf8")).toBe(before);
    expect(existsSync(join(root, "ops"))).toBe(false);
  });

  it("distinguishes upstream movement from an unavailable or malformed ref", () => {
    const root = complete();
    const lines: string[] = [];
    const run = (gh: GhRunner) => main(args(root), gh, s => lines.push(s));
    expect(run(() => response(SPEC_HEAD))).toBe(2);
    expect(run(() => response("invalid"))).toBe(1);
    expect(run(() => response(SPEC).replace("heads/main", "heads/other"))).toBe(1);
    expect(run(() => response(SPEC).replace("commit", "tag"))).toBe(1);
    expect(run(() => { throw new Error("remote error text"); })).toBe(1);
    expect(lines.join("\n")).not.toContain("remote error text");
    expect(lines.at(-1)).toContain("unavailable");
  });

  it("fails closed when the active baseline has no usable main pins", () => {
    const root = complete();
    const path = join(root, "baseline", "R9", "PIN-R9-spec.md");
    writeFileSync(path, pinFile("PIN-R9-spec", { repo: "ethereum/lean-sphincs", commit: SPEC, branch: "other" }, {}));
    let calls = 0;
    const run = () => main(args(root), () => { calls++; return response(SPEC); }, () => {});
    expect(run()).toBe(1);
    rmSync(path);
    expect(run()).toBe(1);
    expect(calls).toBe(0);
  });
});

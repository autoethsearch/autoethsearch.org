// Pure generation shared by the maintainer scheduler and approval gate.
// All text comes from the trusted base. Upstream contributes Git metadata only.
const sha = /^[a-f0-9]{40}$/;
const ignored = new Set([".github/workflows/ci.yml", ".gitignore", "LICENSE-APACHE", "LICENSE-MIT", "evm/.gitignore"]);
const seeds = {
  code: ["COD-checks", "COD-foundry", "COD-gas", "COD-parameters", "COD-python-tests", "COD-vectors"],
  implementations: ["IMP-evm", "IMP-generator", "IMP-proofs", "IMP-signer"],
  spec: ["SPC-correctness", "SPC-encoding", "SPC-fors", "SPC-framing", "SPC-hypertree", "SPC-model", "SPC-overview", "SPC-profiles", "SPC-statements", "SPC-wots"],
};
const task = (n: number) => "TASK-" + String(n).padStart(6, "0");
const suffix = (n: number) => n === 1 ? "" : "-r" + n;

interface Tree {
  sha: string;
  truncated: boolean;
  tree: { type: string; path: string; mode: string; sha: string }[];
}
export function readBlobs(tree: Tree, expected: string) {
  if (tree.truncated !== false || tree.sha !== expected || !sha.test(expected)) throw new Error("Incomplete or unexpected upstream tree");
  const blobs = new Map<string, string>();
  for (const entry of tree.tree) {
    if (entry.type === "tree") continue;
    const path = entry.path;
    if (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode) || typeof entry.sha !== "string" || !sha.test(entry.sha) ||
        typeof path !== "string" || !/^[a-zA-Z0-9._/-]+$/.test(path) || path.split("/").some(part => !part || part === "." || part === "..") ||
        blobs.has(path)) throw new Error("Unexpected upstream entry");
    blobs.set(path, entry.sha);
  }
  return blobs;
}

export function generateBaseline(
  read: (file: string) => string, exists: (file: string) => boolean, baseline: string,
  pins: readonly {id: string; paths: Record<string, string>}[], old: string, head: string,
  date: string, blobs: Map<string, string>, today: string,
): Map<string, string> {
  const files = new Map<string, string>();
  const n = Number(baseline.slice(1));
  const blob = (path: string) => {
    const value = blobs.get(path);
    if (!value) throw new Error("Missing referenced file " + path);
    return value;
  };
  const next = "R" + (n + 1);
  const dir = "baseline/" + next;
  if (exists(dir)) throw new Error("Baseline exists");
  const repin = (s: string) => s.replaceAll(old, head).replaceAll(baseline, next);
  const covered = new Set<string>();
  for (const pin of pins) {
    const paths = Object.keys(pin.paths).filter(p => !p.startsWith("formal/Proof/"));
    if (pin.id.endsWith("-proofs")) {
      for (const path of blobs.keys()) if (path.startsWith("formal/Proof/")) paths.push(path);
    }
    const lines = paths.sort().map(path => {
      covered.add(path);
      return "  " + path + ": " + blob(path);
    });
    const text = read("baseline/" + baseline + "/" + pin.id + ".md");
    files.set(dir + "/" + repin(pin.id) + ".md", repin(text)
      .replace(/\npaths:\n[\s\S]*?\nlicense:/, "\npaths:\n" + lines.join("\n") + "\nlicense:")
      .replace(/^date_pinned: .*$/m, "date_pinned: '" + today + "'"));
  }
  if ([...blobs.keys()].some(path => !covered.has(path) && !ignored.has(path))) throw new Error("New upstream paths require classification");
  const versions = JSON.parse(read("baseline/" + baseline + "/spec-versions.json"));
  const revision = versions.chain[0];
  delete revision.commits_behind_r1;
  Object.assign(revision, { commit: head, date, used_by: pins.map(p => repin(p.id)), commits_behind_canonical: 0 });
  files.set(dir + "/spec-versions.json", JSON.stringify(versions, null, 2) + "\n");
  files.set(dir + "/README.md", repin(read("baseline/" + baseline + "/README.md")).replace(old.slice(0, 12), head.slice(0, 12)));

  // Version the original subject and question set only. Leave existing
  // assignments, findings, decisions and contributed records untouched.
  const protocol = JSON.parse(read("config/project.json")).protocolVersion;
  const copy = (folder: string, before: string, after: string) => {
    const file = folder + "/" + after + ".md";
    if (exists(file)) throw new Error("Record exists " + file);
    const text = read(folder + "/" + before + ".md");
    if (!text.includes("\nbaseline: " + baseline + "\n") || !text.includes(old)) throw new Error("Unexpected source " + before);
    files.set(file, repin(text)
      .replace(/\b(?:COD|SPC|IMP)-[a-z0-9-]+/g, id => id.replace(/-r\d+$/, "") + suffix(n + 1))
      .replace(/^id: TASK-\d+$/m, "id: " + after)
      .replace(/^(created|updated): .*$/gm, "$1: '" + today + "'")
      .replace(/^  tool: .*$/m, "  tool: baseline scheduler")
      .replace(/^  model: .*$/m, "  model: none")
      .replace(/^  operator_reviewed: .*$/m, "  operator_reviewed: false")
      .replace(/^created_by_pr: .*$/m, "created_by_pr: m/upstream-" + head.slice(0, 12))
      .replace(/^source: .*$/m, "source: baseline-change")
      .replace(/^  autonomy: .*$/m, "  autonomy: autopilot")
      .replace(/^  protocol_version: .*$/m, "  protocol_version: " + protocol)
      .replace(/  path: (\S+)\n  blob: [a-f0-9]{40}/g, (_, path) => "  path: " + path + "\n  blob: " + blob(path))
      .replaceAll("Explain how an application would enforce per-key limits of 340,000 and 32,610,000 signatures for the two profiles, including across devices and restores.",
        "Use Profile.limit in formal/Scheme/Spec.lean to derive the per-key request budget for each profile. Include repeats, unsuccessful requests, multiple devices and restores.")
      .replaceAll("Check q / 2^143 against both profiles and the precise theorem hypotheses.",
        "Derive the single-user bound for both profiles from formal/Statements/Security.lean and list its hypotheses."));
  };
  for (const [folder, ids] of Object.entries(seeds)) {
    for (const id of ids) copy("graph/" + folder, id + suffix(n), id + suffix(n + 1));
  }
  for (let i = 1; i <= 115; i++) {
    if (i <= 20 || i > 100) copy("tasks", task(i + 200 * (n - 1)), task(i + 200 * n));
  }
  files.set("README.md", read("README.md").replace("[" + baseline + " baseline](baseline/" + baseline + "/", "[" + next + " baseline](" + dir + "/"));
  files.set("baseline/CURRENT", next + "\n");
  return files;
}

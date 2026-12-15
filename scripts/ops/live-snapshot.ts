// The release must belong to this review. A failed refresh leaves the previous attested release in place.
import { publicTaskLabels } from "../../site/src/lib/task-labels.ts";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { githubRelease, minisignVerify, type ApiSnapshot } from "../../checker/src/index.ts";

const project = JSON.parse(readFileSync("config/project.json", "utf8"));
const protocol = readFileSync("protocol/protocol.txt");
const digest = createHash("sha256").update(protocol).digest("hex");

export function checkSnapshot(data: ApiSnapshot, origin: string, now = Date.now()): void {
  if (origin !== project.siteOrigin) throw new Error("Unrecognized site origin");
  if (data?.schema !== "sphincs-api-snapshot/1" ||
      ![data.tasks, data.leases, data.audit, data.ledger, data.people, data.intake, data.orchestrator_runs].every(Array.isArray) ||
      !data.tasks.length) throw new Error("Missing review data or incorrect snapshot schema");
  const age = now - Date.parse(data.generated_at);
  if (!Number.isFinite(age) || age < -60_000 || age > 15 * 60_000) throw new Error("Stale Task API snapshot");
  const p = data.status?.protocol;
  if (!p || p.version !== project.protocolVersion || p.sha256 !== digest ||
      !p.url.startsWith(`https://github.com/${project.contentRepo}/blob/`)) {
    throw new Error("Task API protocol or repository does not match the checkout");
  }
  const record = githubRelease(".", p.version, protocol, true);
  if (record || p.github_release) {
    if (!record || p.minisign_signed !== false || p.github_release?.pr !== record.pr ||
        p.github_release.approver_id !== record.approver_id || p.github_release.sha256 !== digest ||
        p.github_release.version !== record.version) throw new Error("Protocol approval record mismatch");
    return;
  }
  if (!p.minisign_signed || !project.minisignPubkey || project.minisignPubkey !== p.minisign_pubkey ||
      !project.minisignKeyId || project.minisignKeyId !== p.minisign_key_id) {
    throw new Error("Production requires a signed protocol with the configured project key");
  }
  const sig = readFileSync(`protocol/versions/protocol-v${p.version}.txt.minisig`, "utf8");
  if (!minisignVerify(protocol, sig, project.minisignPubkey).ok) throw new Error("Cannot verify release signature");
}

async function main() {
  const origin = process.env.SITE_ORIGIN;
  const output = process.argv[2];
  if (!origin || !output || origin !== project.siteOrigin) throw new Error("Expected SITE_ORIGIN and output path");
  if (process.env.GITHUB_REPOSITORY !== project.contentRepo) throw new Error("Deployment repository does not match project.json");
  const response = await fetch(`${origin}/api/v1/snapshot`, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Task API HTTP ${response.status}`);
  const data = await response.json() as ApiSnapshot;
  checkSnapshot(data, origin);
  // API-only tasks have no repository file. Their display labels are optional,
  // and a stale or unavailable catalogue must never affect published occupancy.
  let taskLabels: ReturnType<typeof publicTaskLabels> = [];
  try {
    const catalogue = await fetch(`${origin}/api/v1/tasks`, { redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!catalogue.ok) throw new Error("Catalogue unavailable");
    const { tasks } = await catalogue.json() as { tasks: unknown };
    taskLabels = publicTaskLabels(tasks, new Set(data.tasks.map(t => t.id)));
  } catch {
    console.warn("Public task labels unavailable. Showing IDs for API-only tasks.");
  }
  writeFileSync(output, JSON.stringify({ ...data, taskLabels }));
}

if (process.argv[1]?.endsWith("/live-snapshot.ts")) await main();

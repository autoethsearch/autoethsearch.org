import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PROTOCOL_OWNER } from "./protocol-review.ts";

export interface GitHubRelease {
  pr: number;
  sha256: string;
  version: string;
  approver_id: number;
}

function afterSignedReleases(version: string): boolean {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (!match) return false;
  const major = Number(match[1]), minor = Number(match[2]), patch = Number(match[3]);
  if (![major, minor, patch].every(Number.isSafeInteger)) return false;
  if (major !== 1) return major > 1;
  if (minor !== 2) return minor > 2;
  return patch > 6;
}

/**
 * Check the release record from protected main against the exact protocol bytes.
 * Approval is enforced separately by the PR gate and deployment workflow. A record
 * supplied by an untrusted checkout cannot establish GitHub approval on its own.
 */
export function githubRelease(root: string, version: string, bytes: Uint8Array, current = false): GitHubRelease | null {
  if (!afterSignedReleases(version)) return null;
  const header = Buffer.from(bytes).toString("utf8").split("\n", 12).filter(line => line.startsWith("Version:"));
  if (header.length !== 1 || header[0] !== `Version: ${version}`) return null;
  const dir = join(root, "protocol");
  const file = `versions/protocol-v${version}.txt`;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  try {
    const raw = readFileSync(join(dir, file + ".github.json"), "utf8");
    const release = JSON.parse(raw);
    // The four scalar fields cannot contain a colon. Reject duplicate keys that JSON.parse would overwrite.
    if (!release || typeof release !== "object" || Object.keys(release).length !== 4 || raw.split(":").length !== 5 ||
        release.approver_id !== PROTOCOL_OWNER || !Number.isSafeInteger(release.pr) || release.pr <= 0 ||
        release.version !== version || release.sha256 !== sha256) return null;

    const sums = new Map<string, string>();
    for (const line of readFileSync(join(dir, "SHA256SUMS"), "utf8").split("\n")) {
      if (!line) continue;
      const match = /^([0-9a-f]{64})  (\S+)$/.exec(line);
      if (!match || sums.has(match[2]!)) return null;
      sums.set(match[2]!, match[1]!);
    }
    const matches = (path: string) => sums.get(path) === sha256 && readFileSync(join(dir, path)).equals(bytes);
    if (!matches(file) || (current && !matches("protocol.txt"))) return null;
    return { pr: release.pr, sha256, version, approver_id: release.approver_id };
  } catch {
    return null;
  }
}

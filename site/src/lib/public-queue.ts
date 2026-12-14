import { readFileSync } from "node:fs";
import { mergedPulls } from "./merged-findings.ts";
import { findings, buildNow, intakeItems, snapshot, leasesReported } from "./data.ts";
import { repoUrl } from "./config.ts";
import { byAccount } from "./account-index.ts";
import { publishedQueue, linkIntake } from "./readiness.ts";
import { matchSubmissions } from "./fleet.ts";

function load() {
  const file = process.env.PUBLIC_QUEUE_FILE;
  if (!file) return null;
  try {
    const raw:unknown = JSON.parse(readFileSync(file, "utf8"));
    return publishedQueue(raw,buildNow.getTime());
  } catch { return null; }
}

export const pulls = load();
export const handIns = !leasesReported || !pulls ? null : matchSubmissions(snapshot.leases,pulls,repoUrl());
export const {claimsByPull, pullByClaim} = linkIntake(intakeItems,pulls ?? [],repoUrl());
export const submissionsByAccount = byAccount(handIns ?? [], p => p.holder);
export const mergedByFinding = mergedPulls(snapshot, findings, pulls ?? [], repoUrl());

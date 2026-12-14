import { buildNow, findings, reviewAssignments, snapshot } from "./data.ts";
import { handIns } from "./public-queue.ts";
import { startEvidence } from "./start-evidence.ts";

export const recordsByLease = startEvidence(snapshot.leases,findings,handIns ?? [],reviewAssignments.targetFor,buildNow.getTime());

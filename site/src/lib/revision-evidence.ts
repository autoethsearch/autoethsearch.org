import type { NodeEntry } from "./data.ts";
import { mapFiles, recordsFor } from "./map-records.ts";

// Only count explicit file citations the map has already checked against
// the pinned blob. Task attribution alone never establishes a file citation.
export function revisionEvidence(paths: string[]) {
  const files = mapFiles.filter(path => paths.includes(path)).map(path => ({
    path, records: recordsFor(path),
  }));
  const ids = new Set<string>();
  const preview = new Map<string,NodeEntry>();
  for (const {records} of files) {
    for (const record of records) ids.add(record.id);
    // Each file is already ordered by creation date and ID. A later entry
    // cannot be among the first three distinct records across the pin.
    for (const record of records.slice(0,3)) preview.set(record.id, record);
  }
  const recent = [...preview.values()].sort((a,b) =>
    b.created.localeCompare(a.created) || a.id.localeCompare(b.id)).slice(0,3);
  return { files, ids, recent };
}

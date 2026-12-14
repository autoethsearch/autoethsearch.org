import { hasMoreProfiles, profilePaths } from "./data.ts";
import { idPages } from "./id-pages.ts";
import { rankPeople } from "./rank-directory.ts";
import { rosterRows } from "./roster-lookup.ts";

// Resolve handle collisions before splitting the directory. A page alone
// cannot establish whether a name belongs to one published account.
export const rosterPages = idPages(hasMoreProfiles ? rosterRows(rankPeople,profilePaths.unique) : [],
  row => row[0].toLowerCase(),256);

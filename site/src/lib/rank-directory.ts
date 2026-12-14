import { rankFiles } from "./rank-files.ts";
import { allPeopleIds, creditedRecords, overallRanks, personInfo, reviewerWindows } from "./data.ts";
import { reviewFeeds } from "./review-feeds.ts";
import type { RankPerson } from "./rank-lookup.ts";

// Only include facts on public profiles.
// Its content hash keeps an older page from mixing in a newer publication.
export const rankPeople: RankPerson[] = allPeopleIds().map(id => {
  const person = personInfo(id);
  const reviews: RankPerson["reviews"] = {};
  for (const {key,stats} of reviewerWindows) {
    const row = stats.get(id);
    if (row) reviews[key] = [row.decided,row.pending,row.excluded];
  }
  return {id, login:person.login ?? null, records:creditedRecords.get(id)?.length ?? 0,
    overall:overallRanks.get(id), updates:reviewFeeds.get("u"+id)?.items.length,
    observer:person.tier === "T0", reviews};
});
export const {hash:directoryHash,files:directoryFiles} = rankFiles(rankPeople);

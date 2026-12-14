import { recentStarts } from "./data.ts";
import { mapTopics } from "./map-records.ts";
import { accountTopics, mappedWeek } from "./map-week.ts";

// Reuse the same baseline-filtered topics on both maps and all daily rosters.
export const mapHistory = recentStarts && mappedWeek(recentStarts,mapTopics.map(q => q.task ? q.id : ""));
export const topicsByAccount = accountTopics(mapHistory);

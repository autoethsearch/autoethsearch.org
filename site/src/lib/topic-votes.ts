import { deriveCtx, nodeStatus, repo, snapshotMissing } from "./data.ts";
import { nullResultReviews } from "./readiness.ts";

// The assessment and the fleet map use the same tally at publication.
export const topicReviews = nullResultReviews(repo, deriveCtx, nodeStatus, snapshotMissing);

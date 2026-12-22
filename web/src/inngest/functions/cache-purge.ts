import { inngest } from "@/inngest/client";
import { purgeExpiredYoutubeCache } from "@/lib/reference-library/cache-purge";

/**
 * Daily: delete expired YouTube public/search cache rows and library search-usage days older than
 * 30 days (YouTube API policy: refresh or delete public data within 30 days). 05:00 UTC, before
 * youtube-data-purge-daily (05:30) and catalog-refresh-daily (06:00).
 */
export const youtubeCachePurgeDaily = inngest.createFunction(
  { id: "youtube-cache-purge-daily", triggers: [{ cron: "0 5 * * *" }] },
  async ({ step }) => step.run("purge-expired", () => purgeExpiredYoutubeCache()),
);

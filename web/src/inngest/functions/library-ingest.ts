import { inngest } from "@/inngest/client";
import { getDb } from "@/lib/db";
import { ingestTrackedChannel, listTrackedChannelsDueForIngest, wheelChannelLimit } from "@/lib/reference-library/ingest";
import { quotaGate } from "@/lib/youtube/quota";
import { purgeExpiredPublicCache, purgeExpiredSearchCache } from "@/lib/reference-library/store";
import { officialPublicDataClient } from "@/lib/youtube/public-data";

export const libraryChannelIngest = inngest.createFunction(
  { id: "library-channel-ingest", triggers: [{ event: "library/channel.ingest" }] },
  async ({ event, step }) => {
    const { userId, itemId } = event.data as { userId: string; itemId: string };
    const client = officialPublicDataClient();
    if (!client) {
      return { itemId, channelYoutubeId: null, cachedVideos: 0, fetched: false, skipped: "no_youtube_data_api" };
    }
    return step.run("ingest-tracked-channel", async () => {
      const db = getDb();
      return ingestTrackedChannel(db, userId, itemId, client);
    });
  },
);

export const libraryIngestWheel = inngest.createFunction(
  { id: "library-ingest-wheel", triggers: [{ cron: "0 8 * * *" }] },
  async ({ step }) => {
    // Refresh-or-delete ≤ 30 days: expired public rows and search results are removed daily.
    await step.run("purge-expired-public-data", async () => {
      const db = getDb();
      return { videos: await purgeExpiredPublicCache(db), searches: await purgeExpiredSearchCache(db) };
    });
    const due = await step.run("channels-due", async () => {
      const { limit, myChannelsOnly } = wheelChannelLimit(await quotaGate());
      if (limit < 1) return [];
      return listTrackedChannelsDueForIngest(getDb(), limit, { myChannelsOnly });
    });
    if (due.length === 0) return { sent: 0 };
    await step.sendEvent(
      "kick-library-ingest",
      due.map((row) => ({
        name: "library/channel.ingest" as const,
        data: { userId: row.userId, itemId: row.itemId },
      })),
    );
    return { sent: due.length };
  },
);

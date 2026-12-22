import { NonRetriableError } from "inngest";
import { inngest } from "@/inngest/client";
import { R2_PURGE_EVENT, drainR2PurgeQueue } from "@/lib/account/delete";
import { deletePrefix, isDeletablePrefix } from "@/lib/r2";
import { channelsDueForPurge, purgeChannelYoutubeData } from "@/lib/youtube/access-lost";

/** Retry for Delete account when the inline R2 delete failed. One step per prefix, so retries resume. */
export const accountR2Purge = inngest.createFunction(
  { id: "account-r2-purge", retries: 10, triggers: [{ event: R2_PURGE_EVENT }] },
  async ({ event, step }) => {
    const prefixes = (event.data as { prefixes?: unknown }).prefixes;
    if (!Array.isArray(prefixes) || !prefixes.every((p) => typeof p === "string" && isDeletablePrefix(p))) {
      throw new NonRetriableError("account/r2.purge needs creator or Video prefixes only");
    }
    let deleted = 0;
    for (const prefix of prefixes as string[]) {
      deleted += await step.run(`delete-${prefix}`, () => deletePrefix(prefix));
    }
    // Files are gone: clear their rows so the hourly sweep doesn't redo them.
    await step.run("clear-queue", () => drainR2PurgeQueue(async () => undefined, prefixes as string[]));
    return { prefixes: prefixes.length, deleted };
  },
);

/** Hourly: account-deletion file cleanup that is still queued (R2 was down, or the event never ran). */
export const accountR2PurgeSweep = inngest.createFunction(
  { id: "account-r2-purge-sweep", triggers: [{ cron: "30 * * * *" }] },
  async ({ step }) => step.run("drain", () => drainR2PurgeQueue()),
);

/**
 * Daily: delete YouTube API data for channels whose Google access has been lost for 28 days, so it is
 * gone within 30 days of revocation (YouTube API policy III.E.4; privacy policy). Runs at 05:30 UTC.
 */
export const youtubeDataPurgeDaily = inngest.createFunction(
  { id: "youtube-data-purge-daily", triggers: [{ cron: "30 5 * * *" }] },
  async ({ step }) => {
    const due = await step.run("due-channels", () => channelsDueForPurge());
    let purged = 0;
    for (const channelId of due) {
      if (await step.run(`purge-${channelId}`, () => purgeChannelYoutubeData(channelId))) purged += 1;
    }
    return { due: due.length, purged };
  },
);

import { eq, isNotNull, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { inngest } from "@/inngest/client";
import { getOwnedChannel } from "@/lib/youtube/channel-access";
import { ensureReportingJob, queryRetention } from "@/lib/youtube/client";
import { googleAccessStatus, withGoogleToken } from "@/inngest/functions/google-access";
import { selectRetentionQueue } from "@/lib/youtube/retention-queue";
import { refreshChannelHold } from "@/lib/youtube/hold-ingest";
import { newestCatalogFirst } from "@/lib/youtube/catalog";
import { importReachForChannel } from "@/lib/youtube/import-reach";
import { recomputeBrain } from "@/lib/brain/recompute";
import { linkPublishedVideo } from "@/lib/videos/match-published";

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

export const analyticsRetention = inngest.createFunction(
  {
    id: "analytics-retention",
    concurrency: [{ key: "event.data.channelId", limit: 1 }],
    triggers: [{ event: "youtube/analytics.retention" }],
  },
  async ({ event, step }) => {
    const { userId, channelId } = event.data as { userId: string; channelId: string };
    const channel = await step.run("owned-channel", () => getOwnedChannel(userId, channelId));
    if (!channel) return { skipped: "no_channel" };

    const access = await step.run("access-check", () => googleAccessStatus(userId));
    if (access === "missing") return { skipped: "no_google_token" };
    if (access === "lost") return { skipped: "google_access_lost" };

    const hold = await step.run("refresh-hold", () => refreshChannelHold({ channelId, userId }));

    const db = getDb();
    const catalog = await db
      .select()
      .from(schema.youtubeVideos)
      .where(eq(schema.youtubeVideos.channelId, channelId))
      .orderBy(newestCatalogFirst());
    const queued = selectRetentionQueue(catalog);

    const end = new Date();
    const start = new Date();
    start.setUTCDate(start.getUTCDate() - 28);

    let updated = 0;
    for (const video of queued) {
      const report = await step.run(`retention-${video.youtubeVideoId}`, async () => {
        try {
          return await withGoogleToken(userId, (token) =>
            queryRetention(token, video.youtubeVideoId, isoDate(start), isoDate(end)),
          );
        } catch {
          return null;
        }
      });
      if (!report?.rows) continue;
      await step.run(`persist-retention-${video.youtubeVideoId}`, async () => {
        for (const row of report.rows as Array<Array<string | number>>) {
          const elapsed = Number(row[0]);
          await db
            .insert(schema.retentionPoints)
            .values({
              channelId,
              youtubeVideoId: video.youtubeVideoId,
              elapsedRatio: elapsed,
              audienceWatchRatio: row[1] != null ? Number(row[1]) : null,
              relativeRetention: row[2] != null ? Number(row[2]) : null,
            })
            .onConflictDoUpdate({
              target: [
                schema.retentionPoints.channelId,
                schema.retentionPoints.youtubeVideoId,
                schema.retentionPoints.elapsedRatio,
              ],
              set: {
                audienceWatchRatio: row[1] != null ? Number(row[1]) : null,
                relativeRetention: row[2] != null ? Number(row[2]) : null,
              },
            });
        }
        updated += 1;
      });
    }

    await step.sendEvent("recompute", {
      name: "youtube/brain.recompute",
      data: { channelId },
    });
    return { updated: hold.updated, retentionVideosUpdated: updated };
  },
);

export const reportingEnsureJobs = inngest.createFunction(
  {
    id: "reporting-ensure-jobs",
    concurrency: [{ key: "event.data.channelId", limit: 1 }],
    triggers: [{ event: "youtube/reporting.ensure-jobs" }],
  },
  async ({ event, step }) => {
    const { userId, channelId } = event.data as { userId: string; channelId: string };
    const channel = await step.run("owned-channel", () => getOwnedChannel(userId, channelId));
    if (!channel) return { skipped: "no_channel" };

    const access = await step.run("access-check", () => googleAccessStatus(userId));
    if (access === "missing") return { skipped: "no_google_token" };
    if (access === "lost") return { skipped: "google_access_lost" };

    const basic = await step.run("job-basic", () =>
      withGoogleToken(userId, (token) => ensureReportingJob(token, "channel_reach_basic_a1", "Teal Tool reach basic")),
    );
    const combined = await step.run("job-combined", () =>
      withGoogleToken(userId, (token) =>
        ensureReportingJob(token, "channel_reach_combined_a1", "Teal Tool reach combined"),
      ),
    );

    const db = getDb();
    await db
      .update(schema.channels)
      .set({
        reportingJobBasicId: basic.id ?? null,
        reportingJobCombinedId: combined.id ?? null,
      })
      .where(eq(schema.channels.id, channelId));

    await step.sendEvent("import-reach", {
      name: "youtube/reporting.import-reach",
      data: { userId, channelId },
    });

    return { basic: basic.id, combined: combined.id, firstFileHint: "~48h" };
  },
);

export const reportingImportReach = inngest.createFunction(
  { id: "reporting-import-reach", triggers: [{ event: "youtube/reporting.import-reach" }] },
  async ({ event, step }) => {
    const { userId, channelId } = event.data as { userId: string; channelId: string };
    return step.run("import-reach", () => importReachForChannel({ userId, channelId }));
  },
);

export const reportingImportReachDaily = inngest.createFunction(
  { id: "reporting-import-reach-daily", triggers: [{ cron: "0 7 * * *" }] },
  async ({ step }) => {
    const channels = await step.run("channels-with-jobs", async () => {
      const db = getDb();
      return db
        .select({
          id: schema.channels.id,
          userId: schema.channels.userId,
        })
        .from(schema.channels)
        .where(
          or(
            isNotNull(schema.channels.reportingJobCombinedId),
            isNotNull(schema.channels.reportingJobBasicId),
          ),
        );
    });
    if (channels.length === 0) return { sent: 0 };
    await step.sendEvent(
      "kick-imports",
      channels.map((channel) => ({
        name: "youtube/reporting.import-reach" as const,
        data: { userId: channel.userId, channelId: channel.id },
      })),
    );
    return { sent: channels.length };
  },
);

export const captionsPull = inngest.createFunction(
  { id: "captions-pull", triggers: [{ event: "youtube/captions.pull" }] },
  async ({ event }) => {
    return {
      channelId: event.data.channelId,
      skipped: "needs youtube.force-ssl",
    };
  },
);

export const brainRecompute = inngest.createFunction(
  { id: "brain-recompute", triggers: [{ event: "youtube/brain.recompute" }] },
  async ({ event, step }) => {
    const channelId = event.data.channelId as string;
    return step.run("recompute", () => recomputeBrain(channelId));
  },
);

export const videoMatchPublished = inngest.createFunction(
  { id: "video-match-published", triggers: [{ event: "video/match-published" }] },
  async ({ event, step }) => {
    const { videoId, youtubeVideoId } = event.data as {
      videoId: string;
      youtubeVideoId: string;
    };
    await step.run("link", () => linkPublishedVideo(videoId, youtubeVideoId));
    return { videoId, youtubeVideoId };
  },
);

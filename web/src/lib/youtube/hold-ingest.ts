import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newestCatalogFirst } from "@/lib/youtube/catalog";
import { getOwnedChannel } from "@/lib/youtube/channel-access";
import { getAccessToken, queryAverageViewPercentage } from "@/lib/youtube/client";
import { parseVideoAverageViewPercentage, selectRetentionQueue } from "@/lib/youtube/retention-queue";

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

export async function refreshChannelHold(input: { channelId: string; userId: string }) {
  const owned = await getOwnedChannel(input.userId, input.channelId);
  if (!owned) return { skipped: "no_channel" as const, updated: 0 };

  const token = await getAccessToken(input.userId);
  if (!token) return { skipped: "no_google_token" as const, updated: 0 };

  const db = getDb();
  const catalog = await db
    .select({
      youtubeVideoId: schema.youtubeVideos.youtubeVideoId,
      catalogKind: schema.youtubeVideos.catalogKind,
    })
    .from(schema.youtubeVideos)
    .where(eq(schema.youtubeVideos.channelId, input.channelId))
    .orderBy(newestCatalogFirst());
  const queued = selectRetentionQueue(catalog);
  const vodIds = queued
    .filter((row) => row.catalogKind === "regular" || row.catalogKind === "short")
    .map((row) => row.youtubeVideoId);

  const end = new Date();
  const start = new Date();
  start.setUTCDate(start.getUTCDate() - 28);
  const report = await queryAverageViewPercentage(token, vodIds, isoDate(start), isoDate(end));
  const holdByVideo = parseVideoAverageViewPercentage(report);

  for (const [youtubeVideoId, hold] of holdByVideo) {
    await db
      .update(schema.youtubeVideos)
      .set({ avgViewPercentage: hold })
      .where(
        and(
          eq(schema.youtubeVideos.channelId, input.channelId),
          eq(schema.youtubeVideos.youtubeVideoId, youtubeVideoId),
        ),
      );
  }

  return { skipped: null, updated: holdByVideo.size };
}

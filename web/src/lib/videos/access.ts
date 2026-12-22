import { and, eq } from "drizzle-orm";
import { getProductionSettings } from "@/lib/settings/creator-settings";
import { getDb, schema } from "@/lib/db";

export type OwnedVideo = {
  video: typeof schema.videos.$inferSelect;
  channel: typeof schema.channels.$inferSelect | null;
};

export async function getOwnedVideo(userId: string, videoId: string): Promise<OwnedVideo | null> {
  const db = getDb();
  const [video] = await db
    .select()
    .from(schema.videos)
    .where(eq(schema.videos.id, videoId))
    .limit(1);
  if (!video || video.userId !== userId) return null;

  if (!video.channelId) return { video, channel: null };

  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(
      and(eq(schema.channels.id, video.channelId), eq(schema.channels.userId, userId)),
    )
    .limit(1);
  if (!channel) return null;

  return { video, channel };
}

/** TEAL-native choice events stay channel-scoped (CE4). Skip users do not mint a fake channel. */
export function choiceTenantForOwned(
  owned: OwnedVideo,
  userId?: string,
): { userId: string; channelId: string } | null {
  if (!owned.channel) return null;
  return { userId: userId ?? owned.video.userId, channelId: owned.channel.id };
}

export async function ownedIncludePublishSources(owned: OwnedVideo): Promise<boolean> {
  return (await getProductionSettings(owned.video.userId)).includePublishSources;
}

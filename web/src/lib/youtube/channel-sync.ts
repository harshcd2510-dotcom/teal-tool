import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { inngest } from "@/inngest/client";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { getAccessToken, listMineChannel } from "./client";
import { OAUTH_V1_SCOPES } from "./scopes";

/**
 * Synchronizes or creates the channel record for a given user.
 * Safe to call on-demand or from background workers.
 */
export async function syncChannelForUser(userId: string): Promise<typeof schema.channels.$inferSelect | null> {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.userId, userId))
    .limit(1);

  if (existing) {
    return existing;
  }

  const token = await getAccessToken(userId);
  if (!token) return null;

  const channel = await listMineChannel(token);
  if (!channel) return null;

  const youtubeChannelId = channel.id as string;
  const values = {
    userId,
    youtubeChannelId,
    title: channel.snippet?.title ?? "YouTube channel",
    customUrl: channel.snippet?.customUrl ?? null,
    uploadsPlaylistId: channel.contentDetails?.relatedPlaylists?.uploads ?? null,
    oauthScopes: OAUTH_V1_SCOPES.split(" "),
  };

  const [saved] = await db
    .insert(schema.channels)
    .values(values)
    .onConflictDoUpdate({
      target: [schema.channels.userId],
      set: values,
    })
    .returning();

  if (saved) {
    try {
      await inngest.send([
        { name: "youtube/catalog.sync", data: { userId, channelId: saved.id } },
        { name: "youtube/reporting.ensure-jobs", data: { userId, channelId: saved.id } },
      ]);
    } catch (error) {
      console.error("Failed to enqueue catalog sync for channel", safeErrorDetail(error));
    }
  }

  return saved ?? null;
}

import "server-only";

import { and, eq, isNotNull, isNull, lte, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

/**
 * Revoked Google access (privacy policy, YouTube API policy III.E.4): when Google refuses the stored
 * grant we record the first time, and 28 days later the daily purge deletes the channel's YouTube API
 * data unless access came back. The creator's own Teal work (videos, chats, Library) stays.
 */
/**
 * 28, not 30: losing access is only noticed at the next daily refresh (up to a day late) and the purge
 * runs once a day, so 28 keeps deletion within 30 days of the creator revoking access.
 */
export const YOUTUBE_DATA_RETENTION_DAYS = 28;

const DAY_MS = 86_400_000;

/** Same shape as YoutubeApiError, without importing client.ts (which imports this file). */
type ApiErrorLike = { status: number; body: string };

function isApiErrorLike(error: unknown): error is ApiErrorLike {
  return (
    error instanceof Error &&
    typeof (error as Partial<ApiErrorLike>).status === "number" &&
    typeof (error as Partial<ApiErrorLike>).body === "string"
  );
}

/**
 * The refresh token is dead: the creator removed access or Google expired the grant. Narrower than
 * `isGoogleAccessLost`, which also counts 401/403 (a 403 can be a quota error), so a bad day of
 * quota never starts the deletion clock.
 */
export function isGoogleGrantRevoked(error: unknown): boolean {
  return isApiErrorLike(error) && error.status === 400 && /invalid_grant/.test(error.body);
}

export async function markGoogleAccessLost(userId: string, now = new Date()): Promise<void> {
  await getDb()
    .update(schema.channels)
    .set({ googleAccessLostAt: now })
    .where(and(eq(schema.channels.userId, userId), isNull(schema.channels.googleAccessLostAt)));
}

/** Access works again (fresh sign-in, Reconnect or a good refresh): stop the clock. */
export async function clearGoogleAccessLost(userId: string): Promise<void> {
  await getDb()
    .update(schema.channels)
    .set({ googleAccessLostAt: null, youtubeDataPurgedAt: null })
    .where(
      and(
        eq(schema.channels.userId, userId),
        or(isNotNull(schema.channels.googleAccessLostAt), isNotNull(schema.channels.youtubeDataPurgedAt)),
      ),
    );
}

export function purgeCutoff(now = new Date()): Date {
  return new Date(now.getTime() - YOUTUBE_DATA_RETENTION_DAYS * DAY_MS);
}

export async function channelsDueForPurge(now = new Date()): Promise<string[]> {
  const rows = await getDb()
    .select({ id: schema.channels.id })
    .from(schema.channels)
    .where(
      and(
        lte(schema.channels.googleAccessLostAt, purgeCutoff(now)),
        isNull(schema.channels.youtubeDataPurgedAt),
      ),
    );
  return rows.map((row) => row.id);
}

/**
 * Deletes everything Teal read from YouTube for this channel, plus what was computed from it
 * (Brain profile, outcome lessons). Keeps the channel row and its YouTube channel id so the
 * creator's own videos stay attached and Reconnect can refill it. Re-checks the clock inside the
 * transaction so a Reconnect that lands first wins. Returns false when nothing was due.
 */
export async function purgeChannelYoutubeData(channelId: string, now = new Date()): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    const [due] = await tx
      .select({ id: schema.channels.id })
      .from(schema.channels)
      .where(
        and(
          eq(schema.channels.id, channelId),
          lte(schema.channels.googleAccessLostAt, purgeCutoff(now)),
          isNull(schema.channels.youtubeDataPurgedAt),
        ),
      )
      .for("update");
    if (!due) return false;
    await deleteChannelYoutubeData(tx, channelId, now);
    return true;
  });
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * The delete itself: everything Teal read from YouTube for this channel, plus what was computed from it.
 * Used by the 28-day purge and by Disconnect YouTube (which deletes right away).
 */
export async function deleteChannelYoutubeData(tx: Tx, channelId: string, now = new Date()): Promise<void> {
  await tx.delete(schema.youtubeVideos).where(eq(schema.youtubeVideos.channelId, channelId));
  await tx.delete(schema.reachDaily).where(eq(schema.reachDaily.channelId, channelId));
  await tx.delete(schema.retentionPoints).where(eq(schema.retentionPoints.channelId, channelId));
  await tx.delete(schema.captionCues).where(eq(schema.captionCues.channelId, channelId));
  await tx.delete(schema.brainProfiles).where(eq(schema.brainProfiles.channelId, channelId));
  await tx.delete(schema.lessons).where(eq(schema.lessons.channelId, channelId));
  await tx
    .update(schema.channels)
    .set({
      title: "YouTube channel",
      customUrl: null,
      uploadsPlaylistId: null,
      reportingJobBasicId: null,
      reportingJobCombinedId: null,
      brainReadyAt: null,
      reachReadyAt: null,
      captionsReadyAt: null,
      youtubeDataPurgedAt: now,
    })
    .where(eq(schema.channels.id, channelId));
}

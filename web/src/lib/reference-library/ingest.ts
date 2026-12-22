import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import { ReferenceLibraryError } from "./errors.ts";
import { hydrateReference, listDiscoveredVideosForChannels, putPublicCache, type LibraryDb } from "./store.ts";
import { LIBRARY_FIRST_TRACK_PAGES, LIBRARY_INGEST_PAGE_SIZE, MY_CHANNELS_ROLE, OWNED_CHANNEL_TABLES, type LibraryPublicDataClient } from "./types.ts";

const UPLOAD_REFRESH_MS = 24 * 60 * 60 * 1000;

export type IngestChannelResult = {
  itemId: string;
  channelYoutubeId: string | null;
  cachedVideos: number;
  fetched: boolean;
  skipped?: string;
};

export async function ingestPublicChannelUploads(
  db: LibraryDb,
  input: {
    channelYoutubeId: string;
    uploadsPlaylistId?: string | null;
    client: Pick<LibraryPublicDataClient, "listUploads">;
    pageSize?: number;
    pages?: number;
  },
): Promise<{ cachedVideos: number; fetched: boolean; skipped?: string }> {
  const page = await input.client.listUploads({
    channelYoutubeId: input.channelYoutubeId,
    uploadsPlaylistId: input.uploadsPlaylistId,
    pages: input.pages ?? 1,
  });
  if (!page) return { cachedVideos: 0, fetched: false, skipped: "no_youtube_data_api" };
  let cachedVideos = 0;
  for (const video of page.videos.slice(0, (input.pageSize ?? LIBRARY_INGEST_PAGE_SIZE) * (input.pages ?? 1))) {
    if (video.kind !== "video") continue;
    await putPublicCache(db, {
      ...video,
      channelYoutubeId: video.channelYoutubeId ?? input.channelYoutubeId,
    });
    cachedVideos += 1;
  }
  // Only mark discovery complete after every upload write succeeds; empty public
  // channels also have a successful discovery clock separate from metadata TTL.
  await db.update(schema.youtubePublicCache)
    .set({ uploadsFetchedAt: new Date() })
    .where(eq(schema.youtubePublicCache.youtubeId, input.channelYoutubeId));
  return { cachedVideos, fetched: true };
}

export async function ingestTrackedChannel(
  db: LibraryDb,
  userId: string,
  itemId: string,
  client: LibraryPublicDataClient | null,
): Promise<IngestChannelResult> {
  const [row] = await db
    .select()
    .from(schema.referenceItems)
    .where(and(eq(schema.referenceItems.id, itemId), eq(schema.referenceItems.userId, userId)))
    .limit(1);
  if (!row) throw new ReferenceLibraryError("Not found.", "not_found");
  if (row.kind !== "channel") {
    return { itemId, channelYoutubeId: row.youtubeId, cachedVideos: 0, fetched: false, skipped: "not_a_channel" };
  }
  if (!client) {
    return { itemId, channelYoutubeId: row.youtubeId, cachedVideos: 0, fetched: false, skipped: "no_youtube_data_api" };
  }

  const hydrated = await hydrateReference(db, userId, itemId, client.fetchPublic);
  const channelYoutubeId = hydrated.item.youtubeId;
  if (!channelYoutubeId) {
    return { itemId, channelYoutubeId: null, cachedVideos: 0, fetched: false, skipped: "unresolved_channel" };
  }

  const result = await refreshChannelUploads(db, channelYoutubeId, client);
  return { itemId: hydrated.item.id, channelYoutubeId, ...result };
}

/**
 * Caches a channel's public uploads into the shared cache, at most once per 24 h. The channel row
 * must already be cached. First discovery pulls 4 pages (200 uploads); refreshes pull the newest 50.
 * Used by Library tracking and by the context chip's "just this message" channel.
 */
export async function refreshChannelUploads(
  db: LibraryDb,
  channelYoutubeId: string,
  client: Pick<LibraryPublicDataClient, "listUploads">,
): Promise<{ cachedVideos: number; fetched: boolean; skipped?: string }> {
  const [cacheRow] = await db
    .select({
      uploadsFetchedAt: schema.youtubePublicCache.uploadsFetchedAt,
      snippetJson: schema.youtubePublicCache.snippetJson,
    })
    .from(schema.youtubePublicCache)
    .where(eq(schema.youtubePublicCache.youtubeId, channelYoutubeId))
    .limit(1);
  if (cacheRow?.uploadsFetchedAt && cacheRow.uploadsFetchedAt.getTime() > Date.now() - UPLOAD_REFRESH_MS) {
    const existingVideos = await listDiscoveredVideosForChannels(db, [channelYoutubeId]);
    return { cachedVideos: existingVideos.length, fetched: false, skipped: "fresh_cache" };
  }
  const json = cacheRow?.snippetJson;
  const playlist = json && typeof json === "object" ? (json as { uploadsPlaylistId?: unknown }).uploadsPlaylistId : null;
  return ingestPublicChannelUploads(db, {
    channelYoutubeId,
    uploadsPlaylistId: typeof playlist === "string" ? playlist : null,
    client,
    pages: cacheRow?.uploadsFetchedAt ? 1 : LIBRARY_FIRST_TRACK_PAGES,
  });
}

/** Hard ceiling on channels refreshed per daily run, whatever the budget. */
const WHEEL_MAX_CHANNELS = 400;
/** A refresh costs about 3 units (channel, one uploads page, one videos page). */
const UNITS_PER_REFRESH = 3;

/**
 * How many channels the daily refresh may take: half of today's remaining `other` budget, so adds and
 * searches keep the rest. Past the refresh pause, only My channels are refreshed.
 */
export function wheelChannelLimit(gate: { refreshOpen: boolean; otherRemaining: number }): {
  myChannelsOnly: boolean;
  limit: number;
} {
  return {
    myChannelsOnly: !gate.refreshOpen,
    limit: Math.min(WHEEL_MAX_CHANNELS, Math.floor((gate.otherRemaining * 0.5) / UNITS_PER_REFRESH)),
  };
}

export async function listTrackedChannelsDueForIngest(
  db: LibraryDb,
  limit = 40,
  options: { myChannelsOnly?: boolean } = {},
): Promise<Array<{ userId: string; itemId: string }>> {
  const cutoff = new Date(Date.now() - UPLOAD_REFRESH_MS);
  // Channels in someone's My channels are refreshed first (and alone when the budget is tight).
  const isMine = sql<boolean>`exists (
    select 1 from ${schema.referenceItemCollections}
    join ${schema.referenceCollections} on ${schema.referenceCollections.id} = ${schema.referenceItemCollections.collectionId}
    where ${schema.referenceItemCollections.itemId} = ${schema.referenceItems.id}
      and ${schema.referenceCollections.role} = ${MY_CHANNELS_ROLE}
  )`;
  // Filter due rows before bounding work. Distinct channel identities prevent
  // popular channels tracked by many creators from consuming the whole batch.
  const channelKey = sql<string>`coalesce(${schema.referenceItems.youtubeId}, ${schema.referenceItems.id})`;
  const candidates = db.selectDistinctOn([channelKey], {
    userId: schema.referenceItems.userId,
    itemId: schema.referenceItems.id,
    updatedAt: schema.referenceItems.updatedAt,
    uploadsFetchedAt: schema.youtubePublicCache.uploadsFetchedAt,
    isMine: isMine.as("is_mine"),
  }).from(schema.referenceItems)
    .leftJoin(schema.youtubePublicCache, eq(schema.referenceItems.youtubeId, schema.youtubePublicCache.youtubeId))
    .where(and(eq(schema.referenceItems.kind, "channel"), or(
      isNull(schema.youtubePublicCache.uploadsFetchedAt),
      lte(schema.youtubePublicCache.uploadsFetchedAt, cutoff),
      lte(schema.youtubePublicCache.expiresAt, new Date()),
    )))
    .orderBy(channelKey, sql`${isMine} desc`, schema.referenceItems.updatedAt)
    .as("due_channels");
  const due = await db.select({ userId: candidates.userId, itemId: candidates.itemId })
    .from(candidates)
    .where(options.myChannelsOnly ? sql`${candidates.isMine}` : undefined)
    .orderBy(sql`${candidates.isMine} desc`, sql`${candidates.uploadsFetchedAt} asc nulls first`, candidates.updatedAt)
    .limit(Math.max(1, Math.min(500, Math.floor(limit))));
  return due;
}

export async function countOwnedTableRowsForYoutubeChannel(
  db: LibraryDb,
  youtubeChannelId: string,
): Promise<Record<(typeof OWNED_CHANNEL_TABLES)[number], number>> {
  const [channels] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.channels)
    .where(eq(schema.channels.youtubeChannelId, youtubeChannelId));
  const ownedChannelIds = await db
    .select({ id: schema.channels.id })
    .from(schema.channels)
    .where(eq(schema.channels.youtubeChannelId, youtubeChannelId));
  const channelIds = ownedChannelIds.map((row) => row.id);
  const zero = {
    channels: Number(channels?.n ?? 0),
    youtube_videos: 0,
    reach_daily: 0,
    retention_points: 0,
    lessons: 0,
    brain_profile: 0,
    caption_cues: 0,
  } as Record<(typeof OWNED_CHANNEL_TABLES)[number], number>;
  if (channelIds.length === 0) return zero;

  const [videos] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.youtubeVideos)
    .where(inArray(schema.youtubeVideos.channelId, channelIds));
  const [reach] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.reachDaily)
    .where(inArray(schema.reachDaily.channelId, channelIds));
  const [retention] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.retentionPoints)
    .where(inArray(schema.retentionPoints.channelId, channelIds));
  const [lessons] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.lessons)
    .where(inArray(schema.lessons.channelId, channelIds));
  const [brain] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.brainProfiles)
    .where(inArray(schema.brainProfiles.channelId, channelIds));
  const [cues] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.captionCues)
    .where(inArray(schema.captionCues.channelId, channelIds));
  return {
    channels: Number(channels?.n ?? 0),
    youtube_videos: Number(videos?.n ?? 0),
    reach_daily: Number(reach?.n ?? 0),
    retention_points: Number(retention?.n ?? 0),
    lessons: Number(lessons?.n ?? 0),
    brain_profile: Number(brain?.n ?? 0),
    caption_cues: Number(cues?.n ?? 0),
  };
}

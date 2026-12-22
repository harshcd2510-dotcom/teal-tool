import { and, eq, gte, inArray } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import { buildContextPack, CONTEXT_CHANNEL_CAP, channelsInSelection, isEmptySelection, messageChannelItemId, parseRecentPicks, rankContextChannels, type ContextPack, type ContextRecentPick, type ContextSelection } from "./context-chip.ts";
import { getFreshPublicCache, listDiscoveredVideosForChannels, listLibrary, type LibraryDb } from "./store.ts";
import { MY_CHANNELS_ROLE, REFERENCE_EVIDENCE_CLASS, type PublicYoutubeMetadata, type ReferenceItemRecord } from "./types.ts";

const RANK_WINDOW_DAYS = 90;
const EMPTY: ContextPack = { channels: [], hits: [], claims: [], brief: "" };

/** Recent uploads of many channels, for ranking only (bounded by date, not the full 200-video window). */
async function recentVideosForRanking(db: LibraryDb, channelIds: string[], now: Date): Promise<PublicYoutubeMetadata[]> {
  if (channelIds.length === 0) return [];
  const since = new Date(now.getTime() - RANK_WINDOW_DAYS * 86_400_000);
  const rows = await db
    .select()
    .from(schema.youtubePublicCache)
    .where(
      and(
        eq(schema.youtubePublicCache.kind, "video"),
        inArray(schema.youtubePublicCache.channelYoutubeId, channelIds),
        gte(schema.youtubePublicCache.publishedAt, since),
        gte(schema.youtubePublicCache.expiresAt, now),
      ),
    );
  return rows.map((row) => ({
    youtubeId: row.youtubeId,
    kind: row.kind,
    title: row.title,
    description: null,
    thumbUrl: row.thumbUrl,
    channelTitle: row.channelTitle,
    channelYoutubeId: row.channelYoutubeId,
    publishedAt: row.publishedAt,
    durationS: row.durationS,
    viewCount: row.viewCount,
    fetchedAt: row.fetchedAt,
    expiresAt: row.expiresAt,
    fresh: true,
  }));
}

/**
 * Loads a context chip selection under the per-message budget (5 channels, 12 videos, one profile
 * paragraph each). Ids outside the creator's Library are ignored.
 */
export async function loadContextPack(
  db: LibraryDb,
  userId: string,
  selection: ContextSelection,
  query: string,
  now: Date = new Date(),
): Promise<ContextPack> {
  if (isEmptySelection(selection)) return EMPTY;
  const library = await listLibrary(db, userId);
  // "Just this message" channels: stand-in items from the shared public cache, never stored.
  const publicByYoutubeId = { ...library.publicByYoutubeId };
  const messageItems: ReferenceItemRecord[] = [];
  for (const youtubeId of selection.youtubeChannelIds ?? []) {
    if (library.items.some((item) => item.kind === "channel" && item.youtubeId === youtubeId)) continue;
    const cached = await getFreshPublicCache(db, youtubeId, now);
    if (!cached || cached.kind !== "channel") continue;
    publicByYoutubeId[youtubeId] = cached;
    messageItems.push({
      id: messageChannelItemId(youtubeId),
      userId,
      kind: "channel",
      url: null,
      youtubeId,
      canonicalKey: null,
      title: cached.title,
      notes: null,
      styleLabels: [],
      selected: false,
      collectionIds: [],
      evidenceClass: REFERENCE_EVIDENCE_CLASS,
      createdAt: now,
      updatedAt: now,
    });
  }
  // A message channel that is already tracked rides along as that Library item.
  const trackedMessageIds = library.items
    .filter((item) => item.kind === "channel" && item.youtubeId && selection.youtubeChannelIds?.includes(item.youtubeId))
    .map((item) => item.id);
  selection = {
    ...selection,
    itemIds: [...selection.itemIds, ...trackedMessageIds, ...messageItems.map((item) => item.id)],
  };
  const snapshot = { ...library, items: [...library.items, ...messageItems], publicByYoutubeId };
  const myChannels = snapshot.collections.find((row) => row.role === MY_CHANNELS_ROLE) ?? null;
  const all = channelsInSelection(selection, snapshot.items).map((item) => item.youtubeId!);
  const chosen =
    all.length > CONTEXT_CHANNEL_CAP
      ? rankContextChannels({ query, channelYoutubeIds: all, videos: await recentVideosForRanking(db, all, now), now })
      : all;
  const videos = await listDiscoveredVideosForChannels(db, chosen, now);
  // Only the chosen channels go on; the pack never sees the rest of a big collection.
  const items = snapshot.items.filter(
    (item) => item.kind !== "channel" || (item.youtubeId != null && chosen.includes(item.youtubeId)),
  );
  return buildContextPack({
    query,
    selection,
    items,
    publicByYoutubeId: snapshot.publicByYoutubeId,
    videos,
    myChannelsCollectionId: myChannels?.id ?? null,
    now,
  });
}

export type ContextChipOptions = {
  collections: Array<{ id: string; name: string; role: string | null }>;
  channels: Array<{ id: string; title: string; collectionIds: string[] }>;
  /** The account's 3 most recent picks, newest first. */
  recent: ContextRecentPick[];
};

/** What the context chip can offer: the creator's collections and tracked channels (My channels first). */
export async function loadContextChipOptions(db: LibraryDb, userId: string): Promise<ContextChipOptions> {
  const [snapshot, [settings]] = await Promise.all([
    listLibrary(db, userId),
    db
      .select({ recent: schema.creatorSettings.contextRecent })
      .from(schema.creatorSettings)
      .where(eq(schema.creatorSettings.userId, userId))
      .limit(1),
  ]);
  return {
    recent: parseRecentPicks(settings?.recent),
    collections: snapshot.collections.map((row) => ({ id: row.id, name: row.name, role: row.role })),
    channels: snapshot.items
      .filter((item) => item.kind === "channel")
      .map((item) => ({
        id: item.id,
        title:
          item.title ||
          (item.youtubeId ? snapshot.publicByYoutubeId[item.youtubeId]?.title : null) ||
          item.url ||
          "Channel",
        collectionIds: item.collectionIds,
      })),
  };
}

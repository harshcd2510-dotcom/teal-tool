import "server-only";

import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { loadEngineContext } from "@/lib/videos/engine-context";
import { youtubeDataApiKey } from "../youtube/public-data.ts";
import { buildCollectionView, type CollectionView } from "./collection-view.ts";
import { collectionItems, trackedChannelYoutubeIds } from "./retrieve.ts";
import { listDiscoveredVideosForChannels, listLibrary, type LibraryDb } from "./store.ts";
import { listCollectionSuggestions } from "./suggest.ts";
import type { ChannelSearchResult } from "./types.ts";

const MEMORY_NOTE_LINES = 12;

export async function loadCollectionView(
  db: LibraryDb,
  userId: string,
  collectionId: string,
): Promise<{ collection: { id: string; name: string; role: "my_channels" | null }; view: CollectionView } | null> {
  const snapshot = await listLibrary(db, userId);
  const collection = snapshot.collections.find((row) => row.id === collectionId);
  if (!collection) return null;
  const items = collectionItems(snapshot, collectionId);
  const discovered = await listDiscoveredVideosForChannels(db, trackedChannelYoutubeIds(items));
  return {
    collection: { id: collection.id, name: collection.name, role: collection.role },
    view: buildCollectionView({ items, publicByYoutubeId: snapshot.publicByYoutubeId, discovered, now: new Date() }),
  };
}

export async function loadCollectionPage(
  db: LibraryDb,
  userId: string,
  collectionId: string,
): Promise<{
  collection: { id: string; name: string; role: "my_channels" | null };
  view: CollectionView;
  suggestions: { channels: ChannelSearchResult[]; generatedAt: Date | null };
  dataConnected: boolean;
} | null> {
  const loaded = await loadCollectionView(db, userId, collectionId);
  if (!loaded) return null;
  return {
    ...loaded,
    suggestions: await listCollectionSuggestions(db, userId, collectionId),
    dataConnected: Boolean(youtubeDataApiKey()),
  };
}

export type CollectionCardData = {
  id: string;
  name: string;
  role: "my_channels" | null;
  avatars: string[];
  channelCount: number;
  videoCount: number;
  breakoutsThisWeek: number;
  /** Up to four thumbnails for the card cover: breakouts first, then the newest uploads. */
  covers: string[];
};

const CARD_COVERS = 4;

export async function loadCollectionsHome(db: LibraryDb, userId: string): Promise<CollectionCardData[]> {
  const snapshot = await listLibrary(db, userId);
  const now = new Date();
  const out: CollectionCardData[] = [];
  for (const collection of snapshot.collections) {
    const items = collectionItems(snapshot, collection.id);
    const channels = items.filter((item) => item.kind === "channel");
    const discovered = await listDiscoveredVideosForChannels(db, trackedChannelYoutubeIds(items));
    const view = buildCollectionView({ items, publicByYoutubeId: snapshot.publicByYoutubeId, discovered, now });
    out.push({
      id: collection.id,
      name: collection.name,
      role: collection.role,
      avatars: channels
        .map((item) => (item.youtubeId ? snapshot.publicByYoutubeId[item.youtubeId]?.thumbUrl : null))
        .filter((url): url is string => Boolean(url))
        .slice(0, 5),
      channelCount: channels.length,
      videoCount: view.videos.length,
      breakoutsThisWeek: view.breakoutsThisWeek,
      covers: [...new Set([...view.breakouts, ...view.videos].map((video) => video.thumbUrl).filter((url): url is string => Boolean(url)))].slice(0, CARD_COVERS),
    });
  }
  return out;
}

export async function ownedChannelForUser(userId: string): Promise<{ id: string; youtubeChannelId: string | null } | null> {
  const [row] = await getDb()
    .select({ id: schema.channels.id, youtubeChannelId: schema.channels.youtubeChannelId })
    .from(schema.channels)
    .where(eq(schema.channels.userId, userId))
    .limit(1);
  return row ?? null;
}

/** The creator's own channel Memory (owned facts and lessons) as a short note for Teal's prompts. */
export async function channelMemoryNote(userId: string): Promise<string | null> {
  const channel = await ownedChannelForUser(userId);
  if (!channel) return null;
  const ctx = await loadEngineContext(channel.id, userId, { channelMemoryOn: true });
  const lines = ctx.intelligence.claims
    .filter((claim) => claim.scope === "channel")
    .slice(0, MEMORY_NOTE_LINES)
    .map((claim) => `- ${claim.text}`);
  return lines.length > 0 ? lines.join("\n") : null;
}

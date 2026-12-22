import { and, eq } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import { ReferenceLibraryError } from "./errors.ts";
import { refreshChannelUploads } from "./ingest.ts";
import { chargeUntrackedChannelRead, getFreshPublicCache, putPublicCache, type LibraryDb } from "./store.ts";
import type { LibraryPublicDataClient, PublicYoutubeMetadata } from "./types.ts";

const UPLOAD_REFRESH_MS = 24 * 60 * 60 * 1000;

/**
 * Context chip "+ Add a channel → Just this message" (channel context spec §6): reads a channel's
 * public data into the shared cache without adding it to any collection. Fetching costs one of
 * today's new-channel adds; a channel already tracked, or cached in the last 24 h, is free.
 */
export async function prepareMessageChannel(
  db: LibraryDb,
  userId: string,
  youtubeId: string,
  client: LibraryPublicDataClient | null,
): Promise<{ youtubeId: string; title: string | null }> {
  const cached = await getFreshPublicCache(db, youtubeId);
  const [discovery] = cached
    ? await db
        .select({ at: schema.youtubePublicCache.uploadsFetchedAt })
        .from(schema.youtubePublicCache)
        .where(eq(schema.youtubePublicCache.youtubeId, youtubeId))
        .limit(1)
    : [];
  if (cached && discovery?.at && discovery.at.getTime() > Date.now() - UPLOAD_REFRESH_MS) {
    return { youtubeId, title: cached.title };
  }
  if (!client) {
    if (cached) return { youtubeId, title: cached.title };
    throw new ReferenceLibraryError("Channel lookup isn't available right now.", "conflict");
  }
  const [tracked] = await db
    .select({ id: schema.referenceItems.id })
    .from(schema.referenceItems)
    .where(
      and(
        eq(schema.referenceItems.userId, userId),
        eq(schema.referenceItems.kind, "channel"),
        eq(schema.referenceItems.youtubeId, youtubeId),
      ),
    )
    .limit(1);
  if (!tracked) await chargeUntrackedChannelRead(db, userId);
  let channel: PublicYoutubeMetadata | null = cached;
  if (!channel) {
    const snapshot = await client.fetchPublic({ kind: "channel", youtubeId });
    if (!snapshot || snapshot.kind !== "channel") throw new ReferenceLibraryError("Channel not found.", "not_found");
    channel = await putPublicCache(db, snapshot);
  }
  await refreshChannelUploads(db, youtubeId, client);
  return { youtubeId, title: channel.title };
}

import { and, eq, sql } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import { channelHasYouTube } from "../youtube/connection.ts";
import { ReferenceLibraryError } from "./errors.ts";
import { canonicalChannelUrl } from "./parse-youtube.ts";
import { listCollections, saveReference, type LibraryDb } from "./store.ts";
import { MY_CHANNELS_NAME, MY_CHANNELS_ROLE, type ReferenceCollectionRecord, type ReferenceItemRecord } from "./types.ts";

export { MY_CHANNELS_CAP, MY_CHANNELS_NAME, MY_CHANNELS_ROLE } from "./types.ts";

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string; cause?: { code?: string } })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

/**
 * The creator's My channels collection, created on first use. A topic collection already named
 * "My channels" (made before the role existed) is adopted rather than duplicated.
 */
export async function ensureMyChannels(db: LibraryDb, userId: string): Promise<ReferenceCollectionRecord> {
  return (await ensureMyChannelsStatus(db, userId)).collection;
}

async function ensureMyChannelsStatus(
  db: LibraryDb,
  userId: string,
): Promise<{ collection: ReferenceCollectionRecord; created: boolean }> {
  const find = async () => (await listCollections(db, userId)).find((row) => row.role === MY_CHANNELS_ROLE);
  const existing = await find();
  if (existing) return { collection: existing, created: false };

  const adopted = await db
    .update(schema.referenceCollections)
    .set({ role: MY_CHANNELS_ROLE, name: MY_CHANNELS_NAME })
    .where(
      and(
        eq(schema.referenceCollections.userId, userId),
        sql`lower(${schema.referenceCollections.name}) = ${MY_CHANNELS_NAME.toLowerCase()}`,
      ),
    )
    .returning({ id: schema.referenceCollections.id });
  if (adopted.length === 0) {
    try {
      await db.insert(schema.referenceCollections).values({ userId, name: MY_CHANNELS_NAME, role: MY_CHANNELS_ROLE });
    } catch (error) {
      // A parallel request created it first.
      if (!isUniqueViolation(error)) throw error;
    }
  }
  const created = await find();
  if (!created) throw new ReferenceLibraryError("Could not set up My channels.", "invalid");
  return { collection: created, created: true };
}

/**
 * On a Library visit: make sure My channels exists and, the first time only, put the connected channel
 * in it (creators who connected before My channels existed). Later visits respect a removal.
 */
export async function prepareMyChannels(db: LibraryDb, userId: string): Promise<void> {
  const { created } = await ensureMyChannelsStatus(db, userId);
  if (!created) return;
  const verified = await verifiedMyChannelYoutubeId(db, userId);
  if (verified) await addConnectedChannelToMyChannels(db, userId, verified);
}

/** Channel items in My channels (empty when the collection doesn't exist yet). */
export async function listMyChannels(db: LibraryDb, userId: string): Promise<Array<{ itemId: string; youtubeId: string | null }>> {
  return db
    .select({ itemId: schema.referenceItems.id, youtubeId: schema.referenceItems.youtubeId })
    .from(schema.referenceItems)
    .innerJoin(schema.referenceItemCollections, eq(schema.referenceItemCollections.itemId, schema.referenceItems.id))
    .innerJoin(schema.referenceCollections, eq(schema.referenceCollections.id, schema.referenceItemCollections.collectionId))
    .where(
      and(
        eq(schema.referenceCollections.userId, userId),
        eq(schema.referenceCollections.role, MY_CHANNELS_ROLE),
        eq(schema.referenceItems.kind, "channel"),
      ),
    );
}

/** Adds a channel (link, @handle URL or channel URL) to My channels; at most MY_CHANNELS_CAP. */
export async function addToMyChannels(db: LibraryDb, userId: string, channelUrl: string): Promise<ReferenceItemRecord> {
  const mine = await ensureMyChannels(db, userId);
  return saveReference(db, userId, { kind: "channel", url: channelUrl, collectionId: mine.id });
}

/** The connected channel's YouTube id while YouTube is live; null when never connected or disconnected. */
export async function verifiedMyChannelYoutubeId(db: LibraryDb, userId: string): Promise<string | null> {
  const [channel] = await db
    .select({ youtubeChannelId: schema.channels.youtubeChannelId, youtubeDataPurgedAt: schema.channels.youtubeDataPurgedAt })
    .from(schema.channels)
    .where(eq(schema.channels.userId, userId))
    .limit(1);
  return channelHasYouTube(channel) ? channel!.youtubeChannelId : null;
}

/** Connect YouTube puts the connected channel in My channels. Idempotent; a full My channels is left alone. */
export async function addConnectedChannelToMyChannels(db: LibraryDb, userId: string, youtubeChannelId: string): Promise<void> {
  const mine = await ensureMyChannels(db, userId);
  const [present] = await db
    .select({ itemId: schema.referenceItems.id })
    .from(schema.referenceItems)
    .innerJoin(schema.referenceItemCollections, eq(schema.referenceItemCollections.itemId, schema.referenceItems.id))
    .where(
      and(
        eq(schema.referenceItemCollections.collectionId, mine.id),
        eq(schema.referenceItems.youtubeId, youtubeChannelId),
      ),
    )
    .limit(1);
  if (present) return;
  try {
    await addToMyChannels(db, userId, canonicalChannelUrl(youtubeChannelId));
  } catch (error) {
    if (error instanceof ReferenceLibraryError && error.code === "capped") return;
    throw error;
  }
}

import { and, eq, inArray, lte, sql, type ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../db/schema.ts";
import { assertPersistenceAllowed } from "./boundary.ts";
import { pacificDay } from "../youtube/pacific-day.ts";
import {
  asPublicMetadata,
  clampCacheExpiry,
  defaultCacheExpiry,
  servePublicCache,
} from "./cache.ts";
import { OwnedReferenceBoundaryError, ReferenceLibraryError } from "./errors.ts";
import {
  normalizeCollectionName,
  normalizeNotes,
  normalizeStyleLabels,
  normalizeTitle,
  filterLibraryItems,
} from "./normalize.ts";
import { resolveSaveIdentity } from "./parse-youtube.ts";
import {
  LIBRARY_CHANNEL_CAP,
  MY_CHANNELS_CAP,
  MY_CHANNELS_NAME,
  MY_CHANNELS_ROLE,
  LIBRARY_DAILY_CHANNEL_ADDS,
  REFERENCE_ATTACHMENT_ROLES,
  REFERENCE_EVIDENCE_CLASS,
  type LibraryListQuery,
  type LibrarySnapshot,
  type PublicYoutubeMetadata,
  type ReferenceAttachmentRole,
  type ReferenceCollectionRecord,
  type ReferenceItemRecord,
  type SaveReferenceInput,
  type UpdateReferenceInput,
  type VideoReferenceAttachment,
  type YoutubePublicFetcher,
  type YoutubePublicSnapshot,
} from "./types.ts";

export type LibraryDb = PgDatabase<PgQueryResultHKT, typeof schema, ExtractTablesWithRelations<typeof schema>>;

function now(): Date {
  return new Date();
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

function toCollection(row: typeof schema.referenceCollections.$inferSelect): ReferenceCollectionRecord {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    role: row.role === MY_CHANNELS_ROLE ? MY_CHANNELS_ROLE : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toItem(
  row: typeof schema.referenceItems.$inferSelect,
  collectionIds: string[],
): ReferenceItemRecord {
  return {
    id: row.id,
    userId: row.userId,
    kind: row.kind,
    url: row.url,
    youtubeId: row.youtubeId,
    canonicalKey: row.canonicalKey,
    title: row.title,
    notes: row.notes,
    styleLabels: row.styleLabels ?? [],
    selected: row.selected,
    collectionIds,
    evidenceClass: REFERENCE_EVIDENCE_CLASS,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function numberField(json: unknown, key: string): number | null {
  if (!json || typeof json !== "object") return null;
  const value = (json as Record<string, unknown>)[key];
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function stringField(json: unknown, key: string): string | null {
  if (!json || typeof json !== "object") return null;
  const value = (json as Record<string, unknown>)[key];
  return typeof value === "string" && value ? value : null;
}

function toPublicRow(row: typeof schema.youtubePublicCache.$inferSelect): Omit<PublicYoutubeMetadata, "fresh"> {
  return {
    youtubeId: row.youtubeId,
    kind: row.kind,
    title: row.title,
    description: row.description,
    thumbUrl: row.thumbUrl,
    channelTitle: row.channelTitle,
    channelYoutubeId: row.channelYoutubeId,
    publishedAt: row.publishedAt,
    durationS: row.durationS,
    viewCount: row.viewCount,
    fetchedAt: row.fetchedAt,
    expiresAt: row.expiresAt,
    subscriberCount: numberField(row.statisticsJson, "subscriberCount"),
    videoCount: numberField(row.statisticsJson, "videoCount"),
    handle: stringField(row.snippetJson, "customUrl"),
    styleNote: stringField(row.snippetJson, "styleNote"),
    styleNoteTried: Boolean(row.snippetJson && typeof row.snippetJson === "object" && (row.snippetJson as Record<string, unknown>).styleNoteMissing),
  };
}

async function requireCollection(db: LibraryDb, userId: string, collectionId: string) {
  const [row] = await db
    .select()
    .from(schema.referenceCollections)
    .where(
      and(eq(schema.referenceCollections.id, collectionId), eq(schema.referenceCollections.userId, userId)),
    )
    .limit(1);
  if (!row) throw new ReferenceLibraryError("Collection not found.", "not_found");
  return row;
}

async function requireItem(db: LibraryDb, userId: string, itemId: string) {
  const [row] = await db
    .select()
    .from(schema.referenceItems)
    .where(and(eq(schema.referenceItems.id, itemId), eq(schema.referenceItems.userId, userId)))
    .limit(1);
  if (!row) throw new ReferenceLibraryError("Not found.", "not_found");
  return row;
}

function assertNameNotReserved(name: string) {
  if (name.toLowerCase() === MY_CHANNELS_NAME.toLowerCase()) {
    throw new ReferenceLibraryError("That name is reserved for your channels.", "conflict");
  }
}

/** My channels holds channels only, at most MY_CHANNELS_CAP; re-adding a member is a no-op. */
async function assertMyChannelsRoom(
  db: LibraryDb,
  collectionId: string,
  item: { id: string; kind: string },
): Promise<void> {
  if (item.kind !== "channel") throw new ReferenceLibraryError("My channels holds channels only.", "invalid");
  const members = await db
    .select({ itemId: schema.referenceItemCollections.itemId })
    .from(schema.referenceItemCollections)
    .where(eq(schema.referenceItemCollections.collectionId, collectionId));
  if (members.some((row) => row.itemId === item.id)) return;
  if (members.length >= MY_CHANNELS_CAP) {
    throw new ReferenceLibraryError(`My channels holds ${MY_CHANNELS_CAP}. Remove one first.`, "capped");
  }
}

async function findCollectionByName(db: LibraryDb, userId: string, name: string) {
  const [row] = await db
    .select()
    .from(schema.referenceCollections)
    .where(
      and(
        eq(schema.referenceCollections.userId, userId),
        sql`lower(${schema.referenceCollections.name}) = ${name.toLowerCase()}`,
      ),
    )
    .limit(1);
  return row ?? null;
}

async function membershipsForUser(db: LibraryDb, userId: string) {
  return db
    .select({
      itemId: schema.referenceItemCollections.itemId,
      collectionId: schema.referenceItemCollections.collectionId,
    })
    .from(schema.referenceItemCollections)
    .innerJoin(
      schema.referenceItems,
      eq(schema.referenceItemCollections.itemId, schema.referenceItems.id),
    )
    .where(eq(schema.referenceItems.userId, userId));
}

async function collectionIdsByItem(
  db: LibraryDb,
  userId: string,
  itemId?: string,
): Promise<Map<string, string[]>> {
  const rows = await membershipsForUser(db, userId);
  const map = new Map<string, string[]>();
  for (const row of rows) {
    if (itemId && row.itemId !== itemId) continue;
    const list = map.get(row.itemId) ?? [];
    list.push(row.collectionId);
    map.set(row.itemId, list);
  }
  return map;
}

export async function listCollections(db: LibraryDb, userId: string): Promise<ReferenceCollectionRecord[]> {
  const rows = await db
    .select()
    .from(schema.referenceCollections)
    .where(eq(schema.referenceCollections.userId, userId))
    // My channels is pinned first; topic collections follow in creation order.
    .orderBy(sql`${schema.referenceCollections.role} is null`, schema.referenceCollections.createdAt);
  return rows.map(toCollection);
}

export async function createCollection(
  db: LibraryDb,
  userId: string,
  name: string,
): Promise<ReferenceCollectionRecord> {
  const normalized = normalizeCollectionName(name);
  if (!normalized) throw new ReferenceLibraryError("Name the collection first.", "invalid");
  assertNameNotReserved(normalized);
  const clash = await findCollectionByName(db, userId, normalized);
  if (clash) throw new ReferenceLibraryError("You already have a collection with that name.", "conflict");
  try {
    const [row] = await db
      .insert(schema.referenceCollections)
      .values({ userId, name: normalized })
      .returning();
    if (!row) throw new ReferenceLibraryError("Could not create collection.", "invalid");
    return toCollection(row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ReferenceLibraryError("You already have a collection with that name.", "conflict");
    }
    throw error;
  }
}

export async function renameCollection(
  db: LibraryDb,
  userId: string,
  collectionId: string,
  name: string,
): Promise<ReferenceCollectionRecord> {
  const current = await requireCollection(db, userId, collectionId);
  if (current.role === MY_CHANNELS_ROLE) throw new ReferenceLibraryError("My channels can't be renamed.", "forbidden");
  const normalized = normalizeCollectionName(name);
  if (!normalized) throw new ReferenceLibraryError("Name the collection first.", "invalid");
  assertNameNotReserved(normalized);
  const clash = await findCollectionByName(db, userId, normalized);
  if (clash && clash.id !== collectionId) {
    throw new ReferenceLibraryError("You already have a collection with that name.", "conflict");
  }
  const [row] = await db
    .update(schema.referenceCollections)
    .set({ name: normalized, updatedAt: now() })
    .where(
      and(eq(schema.referenceCollections.id, collectionId), eq(schema.referenceCollections.userId, userId)),
    )
    .returning();
  if (!row) throw new ReferenceLibraryError("Collection not found.", "not_found");
  return toCollection(row);
}

export async function deleteCollection(db: LibraryDb, userId: string, collectionId: string): Promise<void> {
  const current = await requireCollection(db, userId, collectionId);
  if (current.role === MY_CHANNELS_ROLE) throw new ReferenceLibraryError("My channels can't be deleted.", "forbidden");
  await db
    .delete(schema.referenceCollections)
    .where(
      and(eq(schema.referenceCollections.id, collectionId), eq(schema.referenceCollections.userId, userId)),
    );
}

export async function getItem(
  db: LibraryDb,
  userId: string,
  itemId: string,
): Promise<ReferenceItemRecord | null> {
  const [row] = await db
    .select()
    .from(schema.referenceItems)
    .where(and(eq(schema.referenceItems.id, itemId), eq(schema.referenceItems.userId, userId)))
    .limit(1);
  if (!row) return null;
  const map = await collectionIdsByItem(db, userId, itemId);
  return toItem(row, map.get(itemId) ?? []);
}

async function loadFreshCacheMap(
  db: LibraryDb,
  youtubeIds: string[],
  at: Date,
): Promise<Record<string, PublicYoutubeMetadata>> {
  const unique = [...new Set(youtubeIds.filter(Boolean))];
  if (unique.length === 0) return {};
  const rows = await db
    .select()
    .from(schema.youtubePublicCache)
    .where(inArray(schema.youtubePublicCache.youtubeId, unique));
  const out: Record<string, PublicYoutubeMetadata> = {};
  const expired: string[] = [];
  for (const row of rows) {
    const served = servePublicCache(toPublicRow(row), at);
    if (served) out[row.youtubeId] = served;
    else expired.push(row.youtubeId);
  }
  if (expired.length > 0) {
    await db.delete(schema.youtubePublicCache).where(inArray(schema.youtubePublicCache.youtubeId, expired));
  }
  return out;
}

export async function listLibrary(
  db: LibraryDb,
  userId: string,
  query: LibraryListQuery = {},
): Promise<LibrarySnapshot> {
  const [collections, itemRows] = await Promise.all([
    listCollections(db, userId),
    db.select().from(schema.referenceItems).where(eq(schema.referenceItems.userId, userId)),
  ]);
  const memberships = await collectionIdsByItem(db, userId);
  let items = itemRows.map((row) => toItem(row, memberships.get(row.id) ?? []));
  const publicByYoutubeId = await loadFreshCacheMap(
    db,
    items.map((item) => item.youtubeId).filter((id): id is string => Boolean(id)),
    now(),
  );
  const extraById: Record<string, string[]> = {};
  for (const item of items) {
    const extra: string[] = [];
    for (const collectionId of item.collectionIds) {
      const collection = collections.find((row) => row.id === collectionId);
      if (collection) extra.push(collection.name);
    }
    const pub = item.youtubeId ? publicByYoutubeId[item.youtubeId] : undefined;
    if (pub?.title) extra.push(pub.title);
    extraById[item.id] = extra;
  }
  items = filterLibraryItems(items, query, extraById);
  items.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  return { collections, items, publicByYoutubeId };
}

async function addMembership(db: LibraryDb, userId: string, itemId: string, collectionId: string) {
  const collection = await requireCollection(db, userId, collectionId);
  const item = await requireItem(db, userId, itemId);
  if (collection.role === MY_CHANNELS_ROLE) await assertMyChannelsRoom(db, collectionId, item);
  await db
    .insert(schema.referenceItemCollections)
    .values({ itemId, collectionId })
    .onConflictDoNothing();
}

export async function addToCollection(
  db: LibraryDb,
  userId: string,
  itemId: string,
  collectionId: string,
): Promise<ReferenceItemRecord> {
  return db.transaction(async (tx) => {
    await addMembership(tx, userId, itemId, collectionId);
    const item = await getItem(tx, userId, itemId);
    if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
    return item;
  });
}

export async function removeFromCollection(
  db: LibraryDb,
  userId: string,
  itemId: string,
  collectionId: string,
): Promise<ReferenceItemRecord> {
  return db.transaction(async (tx) => {
    await requireCollection(tx, userId, collectionId);
    await requireItem(tx, userId, itemId);
    await tx
      .delete(schema.referenceItemCollections)
      .where(
        and(
          eq(schema.referenceItemCollections.itemId, itemId),
          eq(schema.referenceItemCollections.collectionId, collectionId),
        ),
      );
    const item = await getItem(tx, userId, itemId);
    if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
    return item;
  });
}

export async function moveToCollection(
  db: LibraryDb,
  userId: string,
  itemId: string,
  fromCollectionId: string,
  toCollectionId: string,
): Promise<ReferenceItemRecord> {
  return db.transaction(async (tx) => {
    await requireCollection(tx, userId, fromCollectionId);
    await requireCollection(tx, userId, toCollectionId);
    await requireItem(tx, userId, itemId);
    await tx
      .delete(schema.referenceItemCollections)
      .where(
        and(
          eq(schema.referenceItemCollections.itemId, itemId),
          eq(schema.referenceItemCollections.collectionId, fromCollectionId),
        ),
      );
    await tx
      .insert(schema.referenceItemCollections)
      .values({ itemId, collectionId: toCollectionId })
      .onConflictDoNothing();
    const item = await getItem(tx, userId, itemId);
    if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
    return item;
  });
}

/**
 * Serialises one creator's channel adds (the existing-item check, the caps and the insert), so a
 * double-submit links the first save and parallel adds can't slip past a cap.
 */
async function lockCreatorChannelAdds(tx: LibraryDb, userId: string): Promise<void> {
  await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId)).for("update");
}

/**
 * A channel read for one message only (context chip "just this message") costs YouTube quota like an
 * add, so it uses one of today's new-channel adds. It isn't tracked, so the 300 cap doesn't apply.
 */
export async function chargeUntrackedChannelRead(db: LibraryDb, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCreatorChannelAdds(tx, userId);
    await countNewChannelAdd(tx, userId);
  });
}

/**
 * Caps for a channel that isn't tracked yet; call under lockCreatorChannelAdds. The daily count is a
 * counter per Pacific day (YouTube's quota day), so removing channels never hands adds back.
 */
async function assertChannelAddAllowed(tx: LibraryDb, userId: string): Promise<void> {
  const [counts] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(schema.referenceItems)
    .where(and(eq(schema.referenceItems.userId, userId), eq(schema.referenceItems.kind, "channel")));
  if ((counts?.total ?? 0) >= LIBRARY_CHANNEL_CAP) {
    throw new ReferenceLibraryError(
      `You're tracking ${LIBRARY_CHANNEL_CAP} channels, the most for now. Remove one to add another.`,
      "capped",
    );
  }
  await countNewChannelAdd(tx, userId);
}

/** One new channel today (Pacific day); throws once the creator's daily adds are used. */
async function countNewChannelAdd(tx: LibraryDb, userId: string): Promise<void> {
  const counted = await tx
    .insert(schema.libraryAddUsage)
    .values({ userId, day: pacificDay(new Date()), count: 1 })
    .onConflictDoUpdate({
      target: [schema.libraryAddUsage.userId, schema.libraryAddUsage.day],
      set: { count: sql`${schema.libraryAddUsage.count} + 1` },
      setWhere: sql`${schema.libraryAddUsage.count} < ${LIBRARY_DAILY_CHANNEL_ADDS}`,
    })
    .returning({ count: schema.libraryAddUsage.count });
  if (counted.length === 0) {
    throw new ReferenceLibraryError(`That's ${LIBRARY_DAILY_CHANNEL_ADDS} new channels today. Add more tomorrow.`, "capped");
  }
}

export async function saveReference(
  db: LibraryDb,
  userId: string,
  input: SaveReferenceInput,
): Promise<ReferenceItemRecord> {
  const kind = input.kind;
  const identity = resolveSaveIdentity(kind, input.url);
  if (kind !== "note" && !identity) {
    throw new ReferenceLibraryError("Need a public YouTube channel or video URL.", "invalid");
  }
  if (kind === "channel" && identity && identity.entity === "url") {
    throw new ReferenceLibraryError("Use a public YouTube channel URL.", "invalid");
  }
  if (kind === "video" && identity && identity.entity !== "video") {
    throw new ReferenceLibraryError("Use a public YouTube video URL.", "invalid");
  }

  const notes = normalizeNotes(input.notes);
  const title = normalizeTitle(input.title);
  const styleLabels = normalizeStyleLabels(input.styleLabels);
  const url = identity?.url ?? null;
  const youtubeId = identity?.youtubeId ?? null;
  const canonicalKey = kind === "note" ? null : identity?.canonicalKey ?? null;
  const selected = input.selected === true;

  return db.transaction(async (tx) => {
    if (kind === "channel") await lockCreatorChannelAdds(tx, userId);
    const countRows = await tx
      .select({ id: schema.referenceItems.id })
      .from(schema.referenceItems)
      .where(eq(schema.referenceItems.userId, userId));
    assertPersistenceAllowed(countRows.length);

    if (kind !== "note" && canonicalKey) {
      const [existing] = await tx
        .select()
        .from(schema.referenceItems)
        .where(
          and(
            eq(schema.referenceItems.userId, userId),
            eq(schema.referenceItems.kind, kind),
            eq(schema.referenceItems.canonicalKey, canonicalKey),
          ),
        )
        .limit(1);
      if (existing) {
        const [updated] = await tx
          .update(schema.referenceItems)
          .set({
            url,
            youtubeId,
            notes: notes ?? existing.notes,
            title: title ?? existing.title,
            styleLabels: styleLabels.length > 0 ? styleLabels : existing.styleLabels,
            selected: input.selected === undefined ? existing.selected : selected,
            updatedAt: now(),
          })
          .where(eq(schema.referenceItems.id, existing.id))
          .returning();
        if (!updated) throw new ReferenceLibraryError("Not found.", "not_found");
        if (input.collectionId) await addMembership(tx, userId, updated.id, input.collectionId);
        const item = await getItem(tx, userId, updated.id);
        if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
        return item;
      }
    }

    if (kind === "channel") await assertChannelAddAllowed(tx, userId);

    try {
      const [row] = await tx
        .insert(schema.referenceItems)
        .values({
          userId,
          kind,
          url,
          youtubeId,
          canonicalKey,
          title,
          notes,
          styleLabels,
          selected,
        })
        .returning();
      if (!row) throw new ReferenceLibraryError("Could not save.", "invalid");
      if (input.collectionId) await addMembership(tx, userId, row.id, input.collectionId);
      const item = await getItem(tx, userId, row.id);
      if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
      return item;
    } catch (error) {
      if (isUniqueViolation(error) && canonicalKey) {
        const [existing] = await tx
          .select()
          .from(schema.referenceItems)
          .where(
            and(
              eq(schema.referenceItems.userId, userId),
              eq(schema.referenceItems.kind, kind),
              eq(schema.referenceItems.canonicalKey, canonicalKey),
            ),
          )
          .limit(1);
        if (existing) {
          if (input.collectionId) await addMembership(tx, userId, existing.id, input.collectionId);
          const item = await getItem(tx, userId, existing.id);
          if (item) return item;
        }
      }
      throw error;
    }
  });
}

export async function updateReference(
  db: LibraryDb,
  userId: string,
  itemId: string,
  input: UpdateReferenceInput,
): Promise<ReferenceItemRecord> {
  const existing = await requireItem(db, userId, itemId);
  const patch: Partial<typeof schema.referenceItems.$inferInsert> = { updatedAt: now() };
  if (input.notes !== undefined) patch.notes = normalizeNotes(input.notes);
  if (input.title !== undefined) patch.title = normalizeTitle(input.title);
  if (input.styleLabels !== undefined) patch.styleLabels = normalizeStyleLabels(input.styleLabels);
  if (input.selected !== undefined) patch.selected = input.selected;
  if (input.url !== undefined) {
    const identity = resolveSaveIdentity(existing.kind, input.url);
    if (existing.kind !== "note" && !identity) {
      throw new ReferenceLibraryError("Need a public YouTube channel or video URL.", "invalid");
    }
    patch.url = identity?.url ?? null;
    patch.youtubeId = identity?.youtubeId ?? null;
    patch.canonicalKey = identity?.canonicalKey ?? null;
  }
  const [row] = await db
    .update(schema.referenceItems)
    .set(patch)
    .where(and(eq(schema.referenceItems.id, itemId), eq(schema.referenceItems.userId, userId)))
    .returning();
  if (!row) throw new ReferenceLibraryError("Not found.", "not_found");
  const item = await getItem(db, userId, row.id);
  if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
  return item;
}

export async function removeReference(db: LibraryDb, userId: string, itemId: string): Promise<void> {
  await requireItem(db, userId, itemId);
  await db
    .delete(schema.referenceItems)
    .where(and(eq(schema.referenceItems.id, itemId), eq(schema.referenceItems.userId, userId)));
}

export async function putPublicCache(
  db: LibraryDb,
  snapshot: YoutubePublicSnapshot,
  fetchedAt: Date = now(),
  requestedExpiresAt?: Date,
): Promise<PublicYoutubeMetadata> {
  const expiresAt = clampCacheExpiry(fetchedAt, requestedExpiresAt ?? defaultCacheExpiry(fetchedAt));
  const values = {
    youtubeId: snapshot.youtubeId,
    kind: snapshot.kind,
    title: snapshot.title ?? null,
    description: snapshot.description ?? null,
    thumbUrl: snapshot.thumbUrl ?? null,
    channelTitle: snapshot.channelTitle ?? null,
    channelYoutubeId: snapshot.channelYoutubeId ?? null,
    publishedAt: snapshot.publishedAt ?? null,
    durationS: snapshot.durationS ?? null,
    viewCount: snapshot.viewCount ?? null,
    snippetJson: snapshot.snippetJson ?? null,
    statisticsJson: snapshot.statisticsJson ?? null,
    fetchedAt,
    expiresAt,
  };
  await db
    .insert(schema.youtubePublicCache)
    .values(values)
    .onConflictDoUpdate({
      target: schema.youtubePublicCache.youtubeId,
      set: {
        kind: values.kind,
        title: values.title,
        description: values.description,
        thumbUrl: values.thumbUrl,
        channelTitle: values.channelTitle,
        channelYoutubeId: values.channelYoutubeId,
        publishedAt: values.publishedAt,
        durationS: values.durationS,
        viewCount: values.viewCount,
        // A vision style note survives refreshes while the thumbnail itself is unchanged.
        snippetJson: sql`case when ${schema.youtubePublicCache.thumbUrl} is not distinct from excluded.thumb_url
          and ${schema.youtubePublicCache.snippetJson} ? 'styleNote'
          then coalesce(excluded.snippet_json, '{}'::jsonb) || jsonb_build_object('styleNote', ${schema.youtubePublicCache.snippetJson} -> 'styleNote')
          else excluded.snippet_json end`,
        statisticsJson: values.statisticsJson,
        fetchedAt: values.fetchedAt,
        expiresAt: values.expiresAt,
      },
    });
  return asPublicMetadata(
    {
      youtubeId: values.youtubeId,
      kind: values.kind,
      title: values.title,
      description: values.description,
      thumbUrl: values.thumbUrl,
      channelTitle: values.channelTitle,
      channelYoutubeId: values.channelYoutubeId,
      publishedAt: values.publishedAt,
      durationS: values.durationS,
      viewCount: values.viewCount,
      fetchedAt: values.fetchedAt,
      expiresAt: values.expiresAt,
      subscriberCount: numberField(values.statisticsJson, "subscriberCount"),
      videoCount: numberField(values.statisticsJson, "videoCount"),
      handle: stringField(values.snippetJson, "customUrl"),
      styleNote: stringField(values.snippetJson, "styleNote"),
    },
    fetchedAt,
  );
}

export async function getFreshPublicCache(
  db: LibraryDb,
  youtubeId: string,
  at: Date = now(),
): Promise<PublicYoutubeMetadata | null> {
  const [row] = await db
    .select()
    .from(schema.youtubePublicCache)
    .where(eq(schema.youtubePublicCache.youtubeId, youtubeId))
    .limit(1);
  if (!row) return null;
  const served = servePublicCache(toPublicRow(row), at);
  if (!served) {
    await db.delete(schema.youtubePublicCache).where(eq(schema.youtubePublicCache.youtubeId, youtubeId));
    return null;
  }
  return served;
}

export async function purgeExpiredPublicCache(db: LibraryDb, at: Date = now()): Promise<number> {
  const deleted = await db
    .delete(schema.youtubePublicCache)
    .where(lte(schema.youtubePublicCache.expiresAt, at))
    .returning({ youtubeId: schema.youtubePublicCache.youtubeId });
  return deleted.length;
}

export async function purgeExpiredSearchCache(db: LibraryDb, at: Date = now()): Promise<number> {
  const deleted = await db
    .delete(schema.youtubeSearchCache)
    .where(lte(schema.youtubeSearchCache.expiresAt, at))
    .returning({ queryKey: schema.youtubeSearchCache.queryKey });
  return deleted.length;
}

async function mergeResolvedChannel(
  db: LibraryDb,
  userId: string,
  item: typeof schema.referenceItems.$inferSelect,
  snapshot: YoutubePublicSnapshot,
): Promise<string> {
  return db.transaction(async (tx) => {
    const channelId = snapshot.youtubeId;
    const nextKey = `channel:${channelId}`;
    const [other] = await tx
      .select()
      .from(schema.referenceItems)
      .where(
        and(
          eq(schema.referenceItems.userId, userId),
          eq(schema.referenceItems.kind, item.kind),
          eq(schema.referenceItems.canonicalKey, nextKey),
        ),
      )
      .limit(1);
    if (other && other.id !== item.id) {
      const mine = await tx
        .select()
        .from(schema.referenceItemCollections)
        .where(eq(schema.referenceItemCollections.itemId, item.id));
      for (const membership of mine) {
        await tx
          .insert(schema.referenceItemCollections)
          .values({ itemId: other.id, collectionId: membership.collectionId })
          .onConflictDoNothing();
      }
      await tx.delete(schema.referenceItems).where(eq(schema.referenceItems.id, item.id));
      await tx
        .update(schema.referenceItems)
        .set({
          youtubeId: channelId,
          url: snapshot.channelYoutubeId || item.url,
          canonicalKey: nextKey,
          updatedAt: now(),
        })
        .where(eq(schema.referenceItems.id, other.id));
      return other.id;
    }
    await tx
      .update(schema.referenceItems)
      .set({
        youtubeId: channelId,
        canonicalKey: nextKey,
        url: `https://www.youtube.com/channel/${channelId}`,
        updatedAt: now(),
      })
      .where(eq(schema.referenceItems.id, item.id));
    return item.id;
  });
}

export async function hydrateReference(
  db: LibraryDb,
  userId: string,
  itemId: string,
  fetcher?: YoutubePublicFetcher,
): Promise<{ item: ReferenceItemRecord; publicMetadata: PublicYoutubeMetadata | null }> {
  const row = await requireItem(db, userId, itemId);
  if (row.youtubeId) {
    const cached = await getFreshPublicCache(db, row.youtubeId);
    if (cached) {
      const item = await getItem(db, userId, itemId);
      if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
      return { item, publicMetadata: cached };
    }
  }
  if (!fetcher) {
    const item = await getItem(db, userId, itemId);
    if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
    return { item, publicMetadata: null };
  }
  const kind = row.kind === "channel" ? "channel" : "video";
  if (row.kind === "note") {
    const item = await getItem(db, userId, itemId);
    if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
    return { item, publicMetadata: null };
  }
  const snapshot = await fetcher({
    kind,
    youtubeId: row.youtubeId,
    handle: row.canonicalKey?.startsWith("handle:") ? row.canonicalKey.slice("handle:".length) : null,
  });
  if (!snapshot) {
    const item = await getItem(db, userId, itemId);
    if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
    return { item, publicMetadata: null };
  }
  const publicMetadata = await putPublicCache(db, snapshot);
  let resolvedId = row.id;
  if (row.kind === "channel" && snapshot.youtubeId && snapshot.youtubeId !== row.youtubeId) {
    resolvedId = await mergeResolvedChannel(db, userId, row, snapshot);
  }
  const item = await getItem(db, userId, resolvedId);
  if (!item) throw new ReferenceLibraryError("Not found.", "not_found");
  return { item, publicMetadata };
}

async function requireOwnedVideo(db: LibraryDb, userId: string, videoId: string) {
  const [row] = await db
    .select({
      videoId: schema.videos.id,
      userId: schema.videos.userId,
    })
    .from(schema.videos)
    .where(and(eq(schema.videos.id, videoId), eq(schema.videos.userId, userId)))
    .limit(1);
  if (!row) throw new ReferenceLibraryError("Video not found.", "not_found");
  return row;
}

function parseRole(role: string): ReferenceAttachmentRole {
  if (REFERENCE_ATTACHMENT_ROLES.includes(role as ReferenceAttachmentRole)) {
    return role as ReferenceAttachmentRole;
  }
  throw new ReferenceLibraryError("Unknown attachment role.", "invalid");
}

function toAttachment(row: typeof schema.referenceVideoAttachments.$inferSelect): VideoReferenceAttachment {
  return {
    id: row.id,
    videoId: row.videoId,
    itemId: row.itemId,
    role: row.role,
    createdAt: row.createdAt,
    evidenceClass: REFERENCE_EVIDENCE_CLASS,
  };
}

export async function attachReferenceToVideo(
  db: LibraryDb,
  userId: string,
  input: { videoId: string; itemId: string; role?: string },
): Promise<VideoReferenceAttachment> {
  const role = parseRole(input.role ?? "inspiration");
  return db.transaction(async (tx) => {
    await requireOwnedVideo(tx, userId, input.videoId);
    const item = await requireItem(tx, userId, input.itemId);
    if (item.userId !== userId) {
      throw new OwnedReferenceBoundaryError("Cannot attach another creator's reference.");
    }
    const [row] = await tx
      .insert(schema.referenceVideoAttachments)
      .values({ videoId: input.videoId, itemId: input.itemId, role })
      .onConflictDoNothing()
      .returning();
    if (row) return toAttachment(row);
    const [existing] = await tx
      .select()
      .from(schema.referenceVideoAttachments)
      .where(
        and(
          eq(schema.referenceVideoAttachments.videoId, input.videoId),
          eq(schema.referenceVideoAttachments.itemId, input.itemId),
          eq(schema.referenceVideoAttachments.role, role),
        ),
      )
      .limit(1);
    if (!existing) throw new ReferenceLibraryError("Could not attach.", "invalid");
    return toAttachment(existing);
  });
}

export async function detachReferenceFromVideo(
  db: LibraryDb,
  userId: string,
  input: { videoId: string; itemId: string; role?: string },
): Promise<void> {
  await requireOwnedVideo(db, userId, input.videoId);
  await requireItem(db, userId, input.itemId);
  if (input.role) {
    const role = parseRole(input.role);
    await db
      .delete(schema.referenceVideoAttachments)
      .where(
        and(
          eq(schema.referenceVideoAttachments.videoId, input.videoId),
          eq(schema.referenceVideoAttachments.itemId, input.itemId),
          eq(schema.referenceVideoAttachments.role, role),
        ),
      );
    return;
  }
  await db
    .delete(schema.referenceVideoAttachments)
    .where(
      and(
        eq(schema.referenceVideoAttachments.videoId, input.videoId),
        eq(schema.referenceVideoAttachments.itemId, input.itemId),
      ),
    );
}

export async function listVideoReferenceAttachments(
  db: LibraryDb,
  userId: string,
  videoId: string,
): Promise<{ attachments: VideoReferenceAttachment[]; items: ReferenceItemRecord[] }> {
  await requireOwnedVideo(db, userId, videoId);
  const rows = await db
    .select()
    .from(schema.referenceVideoAttachments)
    .where(eq(schema.referenceVideoAttachments.videoId, videoId));
  const attachments = rows.map(toAttachment);
  const itemIds = [...new Set(attachments.map((row) => row.itemId))];
  if (itemIds.length === 0) return { attachments, items: [] };
  const itemRows = await db
    .select()
    .from(schema.referenceItems)
    .where(and(eq(schema.referenceItems.userId, userId), inArray(schema.referenceItems.id, itemIds)));
  const memberships = await collectionIdsByItem(db, userId);
  return {
    attachments,
    items: itemRows.map((row) => toItem(row, memberships.get(row.id) ?? [])),
  };
}

export async function listDiscoveredVideosForChannels(
  db: LibraryDb,
  channelYoutubeIds: string[],
  at: Date = now(),
): Promise<PublicYoutubeMetadata[]> {
  const unique = [...new Set(channelYoutubeIds.filter(Boolean))];
  if (unique.length === 0) return [];
  const rows = await db
    .select()
    .from(schema.youtubePublicCache)
    .where(
      and(eq(schema.youtubePublicCache.kind, "video"), inArray(schema.youtubePublicCache.channelYoutubeId, unique)),
    );
  const out: PublicYoutubeMetadata[] = [];
  for (const row of rows) {
    const served = servePublicCache(toPublicRow(row), at);
    if (served) out.push(served);
  }
  out.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
  return out;
}

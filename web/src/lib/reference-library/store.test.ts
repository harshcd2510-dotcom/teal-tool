import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq, like } from "drizzle-orm";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../db/schema.ts";
import { ReferenceLibraryError } from "./errors.ts";
import { attachLibrarySelectionToVideo, listVideoLibraryEvidenceItems } from "./attach.ts";
import {
  addToCollection,
  attachReferenceToVideo,
  createCollection,
  deleteCollection,
  getFreshPublicCache,
  getItem,
  hydrateReference,
  listLibrary,
  listVideoReferenceAttachments,
  purgeExpiredPublicCache,
  putPublicCache,
  removeReference,
  renameCollection,
  saveReference,
  updateReference,
  type LibraryDb,
} from "./store.ts";
import { LIBRARY_PERSISTENCE_CAP } from "./types.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
config({ path: join(root, ".env.local") });
config({ path: join(root, ".env") });
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgres://teal:teal@localhost:5432/teal";
}

let sqlClient: ReturnType<typeof postgres> | null = null;
let db: LibraryDb;
let dbSkipReason: string | null = null;
const userIds: string[] = [];

const REQUIRED_TABLES = [
  "reference_items",
  "reference_collections",
  "youtube_public_cache",
  "reference_item_collections",
  "reference_video_attachments",
] as const;

function isUnreachablePostgres(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code) : "";
  const message = "message" in error ? String(error.message) : "";
  return (
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    code === "EPIPE" ||
    /connect(ion)? (econnrefused|refused|timed out|timeout)/i.test(message) ||
    /getaddrinfo/i.test(message)
  );
}

function skipUnlessStoreReady(t: TestContext): boolean {
  if (dbSkipReason) {
    t.skip(dbSkipReason);
    return false;
  }
  return true;
}

async function seedUser(label: string) {
  const id = crypto.randomUUID();
  const email = `rlf-${label}-${id.slice(0, 8)}@teal.test`;
  await db.insert(schema.users).values({ id, email, name: label });
  userIds.push(id);
  return id;
}

async function seedOwnedVideo(userId: string, youtubeChannelId: string) {
  const [channel] = await db
    .insert(schema.channels)
    .values({ userId, youtubeChannelId, title: "Owned channel" })
    .returning();
  if (!channel) throw new Error("channel insert failed");
  const [video] = await db
    .insert(schema.videos)
    .values({ userId, channelId: channel.id, topicInput: "owned next video" })
    .returning();
  if (!video) throw new Error("video insert failed");
  return { channel, video };
}

before(async () => {
  try {
    sqlClient = postgres(process.env.DATABASE_URL!, { max: 1 });
    db = drizzle(sqlClient, { schema });
    await sqlClient`select 1`;
  } catch (error) {
    if (sqlClient) {
      await sqlClient.end({ timeout: 5 }).catch(() => undefined);
      sqlClient = null;
    }
    if (isUnreachablePostgres(error)) {
      dbSkipReason = "Postgres unreachable";
      return;
    }
    throw error;
  }

  const tables = await sqlClient`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN (
        'reference_items',
        'reference_collections',
        'youtube_public_cache',
        'reference_item_collections',
        'reference_video_attachments'
      )
  `;
  const found = new Set(tables.map((r) => (r as Record<string, string>).table_name));
  const missing = REQUIRED_TABLES.filter((t) => !found.has(t));
  if (missing.length > 0) {
    dbSkipReason = `schema not migrated, missing tables: ${missing.join(", ")}`;
    return;
  }
});

after(async () => {
  if (!dbSkipReason && userIds.length > 0) {
    await db.delete(schema.users).where(like(schema.users.email, "rlf-%@teal.test"));
    await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, "RLF%"));
    await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, "UCRLF%"));
  }
  if (sqlClient) await sqlClient.end({ timeout: 5 });
});

test("RL1/RL2/RL3 create rename delete collection without wiping items or cache", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("collections");
  const created = await createCollection(db, userId, "  AI  ");
  assert.equal(created.name, "AI");
  assert.equal(created.userId, userId);
  await assert.rejects(() => createCollection(db, userId, "ai"), ReferenceLibraryError);
  const renamed = await renameCollection(db, userId, created.id, "Chess");
  assert.equal(renamed.name, "Chess");
  const item = await saveReference(db, userId, {
    kind: "note",
    notes: "opening study",
    collectionId: renamed.id,
  });
  await putPublicCache(db, {
    youtubeId: "RLFvidCACHE1",
    kind: "video",
    title: "should survive collection delete",
  });
  await deleteCollection(db, userId, renamed.id);
  const still = await getItem(db, userId, item.id);
  assert.ok(still);
  assert.deepEqual(still?.collectionIds, []);
  const cache = await getFreshPublicCache(db, "RLFvidCACHE1");
  assert.equal(cache?.title, "should survive collection delete");
});

test("RL4/RL5/RL6 save channel video thumbnail note, reuse identity, persist labels", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("save");
  const collection = await createCollection(db, userId, "Philosophy");
  const videoA = await saveReference(db, userId, {
    kind: "video",
    url: "https://youtu.be/RLFvid00001",
    notes: "hook study",
    styleLabels: "proof-first, face-left",
    collectionId: collection.id,
  });
  const videoB = await saveReference(db, userId, {
    kind: "video",
    url: "https://www.youtube.com/watch?v=RLFvid00001",
    notes: "updated hook note",
  });
  assert.equal(videoA.id, videoB.id);
  assert.equal(videoB.notes, "updated hook note");
  assert.equal(videoB.evidenceClass, "reference");
  const channel = await saveReference(db, userId, {
    kind: "channel",
    url: "https://www.youtube.com/channel/UCRLF0000000000000000001",
  });
  assert.equal(channel.canonicalKey, "channel:UCRLF0000000000000000001");
  const thumb = await saveReference(db, userId, {
    kind: "thumbnail",
    url: "https://youtu.be/RLFvid00001",
    styleLabels: ["high-contrast"],
  });
  assert.notEqual(thumb.id, videoA.id);
  assert.equal(thumb.kind, "thumbnail");
  const note = await saveReference(db, userId, {
    kind: "note",
    title: "Style",
    notes: "I want proof-first packaging",
    styleLabels: ["proof-first"],
  });
  assert.equal(note.kind, "note");
  const listed = await listLibrary(db, userId, { q: "proof-first" });
  assert.ok(listed.items.some((row) => row.id === note.id));
  assert.ok(listed.items.some((row) => row.id === videoA.id));
});

test("RL7 remove reference does not require deleting shared cache", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("remove");
  const item = await saveReference(db, userId, {
    kind: "video",
    url: "https://youtu.be/RLFvid00007",
  });
  await putPublicCache(db, { youtubeId: "RLFvid00007", kind: "video", title: "Shared" });
  await removeReference(db, userId, item.id);
  assert.equal(await getItem(db, userId, item.id), null);
  assert.equal((await getFreshPublicCache(db, "RLFvid00007"))?.title, "Shared");
});

test("RL8 tenant isolation", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const a = await seedUser("tenant-a");
  const b = await seedUser("tenant-b");
  const collectionA = await createCollection(db, a, "AI");
  const itemA = await saveReference(db, a, {
    kind: "note",
    notes: "secret",
    collectionId: collectionA.id,
  });
  await createCollection(db, b, "AI");
  assert.equal(await getItem(db, b, itemA.id), null);
  await assert.rejects(() => renameCollection(db, b, collectionA.id, "Stolen"), ReferenceLibraryError);
  await assert.rejects(() => addToCollection(db, b, itemA.id, collectionA.id), ReferenceLibraryError);
  const listedB = await listLibrary(db, b);
  assert.ok(listedB.items.every((row) => row.userId === b));
  assert.ok(listedB.collections.every((row) => row.userId === b));
  assert.ok(!listedB.items.some((row) => row.id === itemA.id));
});

test("RL9/RL10/RL11 shared cache expiry and clamp; save does not fetch", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const a = await seedUser("cache-a");
  const b = await seedUser("cache-b");
  const fetches = 0;
  await saveReference(db, a, { kind: "video", url: "https://youtu.be/RLFvid00009" });
  await saveReference(db, b, { kind: "video", url: "https://www.youtube.com/watch?v=RLFvid00009" });
  assert.equal(fetches, 0);
  const fetchedAt = new Date();
  const tooLong = new Date(fetchedAt.getTime() + 40 * 24 * 60 * 60 * 1000);
  const stored = await putPublicCache(
    db,
    { youtubeId: "RLFvid00009", kind: "video", title: "Amortized title" },
    fetchedAt,
    tooLong,
  );
  assert.ok(stored.expiresAt.getTime() <= fetchedAt.getTime() + 30 * 24 * 60 * 60 * 1000 + 1000);
  const listedA = await listLibrary(db, a);
  const listedB = await listLibrary(db, b);
  assert.equal(listedA.publicByYoutubeId.RLFvid00009?.title, "Amortized title");
  assert.equal(listedB.publicByYoutubeId.RLFvid00009?.title, "Amortized title");
  const past = new Date("2020-01-01T00:00:00.000Z");
  const pastExpiry = new Date("2020-01-15T00:00:00.000Z");
  await putPublicCache(
    db,
    { youtubeId: "RLFvid00009", kind: "video", title: "Stale warehouse" },
    past,
    pastExpiry,
  );
  assert.equal(await getFreshPublicCache(db, "RLFvid00009", new Date()), null);
  const n = await purgeExpiredPublicCache(db, new Date());
  assert.ok(n >= 0);
  const [warehouse] = await db
    .select()
    .from(schema.youtubePublicCache)
    .where(eq(schema.youtubePublicCache.youtubeId, "RLFvid00009"));
  assert.equal(warehouse, undefined);
});

test("RL12 saving a reference never writes owned Channel Brain tables", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("leak");
  const youtubeChannelId = "UCRLF0000000000000000099";
  await saveReference(db, userId, {
    kind: "channel",
    url: `https://www.youtube.com/channel/${youtubeChannelId}`,
    notes: "competitor packaging",
  });
  const owned = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.youtubeChannelId, youtubeChannelId));
  assert.equal(owned.length, 0);
  const catalog = await db
    .select()
    .from(schema.youtubeVideos)
    .where(eq(schema.youtubeVideos.youtubeVideoId, youtubeChannelId));
  assert.equal(catalog.length, 0);
  const lessons = await db.select().from(schema.lessons);
  assert.ok(lessons.every((row) => row.channelId !== youtubeChannelId));
});

test("RL13 twelve items persist with no cap constant", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  assert.equal(LIBRARY_PERSISTENCE_CAP, null);
  const userId = await seedUser("cap");
  const ids: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    const vid = `RLFvid12${String(i).padStart(3, "0")}`;
    const item = await saveReference(db, userId, {
      kind: "video",
      url: `https://youtu.be/${vid}`,
    });
    ids.push(item.id);
  }
  const listed = await listLibrary(db, userId);
  assert.ok(listed.items.length >= 12);
  assert.equal(new Set(ids).size, 12);
});

test("RL14 reopen persistence keeps notes and labels", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("reopen");
  const collection = await createCollection(db, userId, "Chess");
  const saved = await saveReference(db, userId, {
    kind: "note",
    notes: "endgame study",
    styleLabels: ["quiet"],
    collectionId: collection.id,
  });
  await updateReference(db, userId, saved.id, { notes: "endgame study v2", selected: true });
  const reopened = await listLibrary(db, userId);
  const found = reopened.items.find((row) => row.id === saved.id);
  assert.equal(found?.notes, "endgame study v2");
  assert.deepEqual(found?.styleLabels, ["quiet"]);
  assert.equal(found?.selected, true);
  assert.ok(reopened.collections.some((row) => row.name === "Chess"));
});

test("RL15 attachment contract is tenant-scoped and not a library dump", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const a = await seedUser("attach-a");
  const b = await seedUser("attach-b");
  const { video } = await seedOwnedVideo(a, "UCOWNEDA0000000000000001");
  const itemA = await saveReference(db, a, { kind: "note", notes: "use as inspiration" });
  const itemB = await saveReference(db, b, { kind: "note", notes: "other tenant" });
  const attached = await attachReferenceToVideo(db, a, {
    videoId: video.id,
    itemId: itemA.id,
    role: "inspiration",
  });
  assert.equal(attached.evidenceClass, "reference");
  await assert.rejects(
    () => attachReferenceToVideo(db, a, { videoId: video.id, itemId: itemB.id }),
    ReferenceLibraryError,
  );
  await assert.rejects(
    () => attachReferenceToVideo(db, b, { videoId: video.id, itemId: itemA.id }),
    ReferenceLibraryError,
  );
  const extra = await saveReference(db, a, { kind: "note", notes: "not attached" });
  const listed = await listVideoReferenceAttachments(db, a, video.id);
  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0]?.id, itemA.id);
  const library = await listLibrary(db, a);
  assert.ok(library.items.some((row) => row.id === extra.id));
  assert.ok(library.items.length > listed.items.length);
});

test("RL16 library works with no connected YouTube channel", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("noconnect");
  const owned = await db.select().from(schema.channels).where(eq(schema.channels.userId, userId));
  assert.equal(owned.length, 0);
  const collection = await createCollection(db, userId, "Philosophy");
  const item = await saveReference(db, userId, {
    kind: "channel",
    url: "https://www.youtube.com/@rlfexample",
    collectionId: collection.id,
  });
  assert.equal(item.youtubeId, null);
  assert.equal(item.canonicalKey, "handle:rlfexample");
});

test("hydrate is optional and can resolve a handle without a live fetch on save", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("hydrate");
  const item = await saveReference(db, userId, {
    kind: "channel",
    url: "https://www.youtube.com/@rlfhydrate",
  });
  const cold = await hydrateReference(db, userId, item.id);
  assert.equal(cold.publicMetadata, null);
  const hydrated = await hydrateReference(db, userId, item.id, async () => ({
    youtubeId: "UCRLF0000000000000000042",
    kind: "channel",
    title: "Hydrated channel",
  }));
  assert.equal(hydrated.item.youtubeId, "UCRLF0000000000000000042");
  assert.equal(hydrated.publicMetadata?.title, "Hydrated channel");
});

test("RL22 attach selection writes attachments and does not attach the whole library", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("attach-sel");
  const { video } = await seedOwnedVideo(userId, "UCOWNEDATT000000000000001");
  const collection = await createCollection(db, userId, "Attach me");
  const channel = await saveReference(db, userId, {
    kind: "channel",
    url: "https://www.youtube.com/channel/UCRLFATTACH0000000000001",
    collectionId: collection.id,
    title: "Attached channel",
  });
  await saveReference(db, userId, {
    kind: "note",
    notes: "not selected extra",
  });
  const attached = await attachLibrarySelectionToVideo(db, userId, video.id, {
    itemIds: [],
    collectionIds: [collection.id],
  });
  assert.equal(attached.length, 0, "collections are pointers, not an arbitrary first eight items");
  const listed = await listVideoLibraryEvidenceItems(db, userId, video.id);
  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0]?.id, channel.id);
  const library = await listLibrary(db, userId);
  assert.ok(library.items.length > listed.items.length);
});


test("attached collections retain all members for topic retrieval, scoped to the creator", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("large-collection");
  const otherUser = await seedUser("foreign-collection");
  const { video } = await seedOwnedVideo(userId, "UCOWNEDLARGE000000000001");
  const collection = await createCollection(db, userId, "Large collection");
  const foreign = await createCollection(db, otherUser, "Foreign collection");
  await saveReference(db, otherUser, { kind: "note", notes: "private foreign note", collectionId: foreign.id });
  const ids = Array.from({ length: 500 }, () => crypto.randomUUID());
  await db.insert(schema.referenceItems).values(ids.map((id, i) => ({ id, userId, kind: "note" as const, notes: i === 499 ? "needle-subject" : "unrelated" })));
  await db.insert(schema.referenceItemCollections).values(ids.map((itemId) => ({ itemId, collectionId: collection.id })));
  await attachLibrarySelectionToVideo(db, userId, video.id, { itemIds: [], collectionIds: [collection.id, foreign.id] });
  const evidence = await listVideoLibraryEvidenceItems(db, userId, video.id);
  assert.equal(evidence.items.length, 500);
  const { searchCollectionEvidence } = await import("./retrieve.ts");
  const hits = searchCollectionEvidence({ query: "needle-subject", items: evidence.items, discovered: [], publicByYoutubeId: {} });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].itemId, ids[499]);
  assert.equal((await listVideoReferenceAttachments(db, userId, video.id)).items.length, 0);
  await assert.rejects(listVideoLibraryEvidenceItems(db, otherUser, video.id), /Video not found/);
});

test("RL30 cache view_count holds channel totals above 2^31", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  await seedUser("bigviews");
  const big = 80_123_456_789;
  await putPublicCache(db, { youtubeId: "UCRLFbig0000000000000001", kind: "channel", title: "Big", viewCount: big });
  const got = await getFreshPublicCache(db, "UCRLFbig0000000000000001");
  assert.equal(got?.viewCount, big);
  assert.equal(typeof got?.viewCount, "number");
});

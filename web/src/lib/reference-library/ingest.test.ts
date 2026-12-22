import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq, like } from "drizzle-orm";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../db/schema.ts";
import { ingestTrackedChannel, listTrackedChannelsDueForIngest, wheelChannelLimit } from "./ingest.ts";
import { addToMyChannels } from "./my-channels.ts";
import { createCollection, listDiscoveredVideosForChannels, saveReference, type LibraryDb } from "./store.ts";
import type { LibraryPublicDataClient } from "./types.ts";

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

function skipUnlessStoreReady(t: TestContext): boolean {
  if (dbSkipReason) {
    t.skip(dbSkipReason);
    return false;
  }
  return true;
}

async function seedUser(label: string) {
  const id = crypto.randomUUID();
  const email = `rling-${label}-${id.slice(0, 8)}@teal.test`;
  await db.insert(schema.users).values({ id, email, name: label });
  userIds.push(id);
  return id;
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
    dbSkipReason = "Postgres unreachable";
    void error;
    return;
  }
});

after(async () => {
  if (!dbSkipReason && userIds.length > 0) {
    await db.delete(schema.users).where(like(schema.users.email, "rling-%@teal.test"));
    await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, "RLING%"));
    await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, "UCRLING%"));
  }
  if (sqlClient) await sqlClient.end({ timeout: 5 });
});

function fakeClient(): LibraryPublicDataClient {
  return {
    fetchPublic: async () => ({
      youtubeId: "UCRLING00000000000000001",
      kind: "channel",
      title: "Reference channel",
      snippetJson: { uploadsPlaylistId: "UURLING0001" },
    }),
    listUploads: async () => ({
      uploadsPlaylistId: "UURLING0001",
      videos: [
        {
          youtubeId: "RLINGvid0001",
          kind: "video",
          title: "Endgame study upload",
          channelTitle: "Reference channel",
          channelYoutubeId: "UCRLING00000000000000001",
          publishedAt: new Date("2026-08-01T00:00:00Z"),
        },
        {
          youtubeId: "RLINGvid0002",
          kind: "video",
          title: "Opening traps",
          channelTitle: "Reference channel",
          channelYoutubeId: "UCRLING00000000000000001",
          publishedAt: new Date("2026-08-02T00:00:00Z"),
        },
      ],
    }),
  };
}

test("RL17 ingest writes shared cache and never owned catalog tables", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("ingest");
  const collection = await createCollection(db, userId, "Chess ingest");
  const channel = await saveReference(db, userId, {
    kind: "channel",
    url: "https://www.youtube.com/@rlingest",
    collectionId: collection.id,
  });
  const result = await ingestTrackedChannel(db, userId, channel.id, fakeClient());
  assert.equal(result.channelYoutubeId, "UCRLING00000000000000001");
  assert.equal(result.cachedVideos, 2);
  const discovered = await listDiscoveredVideosForChannels(db, ["UCRLING00000000000000001"]);
  assert.ok(discovered.some((row) => row.title === "Endgame study upload"));
  const owned = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.youtubeChannelId, "UCRLING00000000000000001"));
  assert.equal(owned.length, 0);
  const catalog = await db
    .select()
    .from(schema.youtubeVideos)
    .where(eq(schema.youtubeVideos.youtubeVideoId, "RLINGvid0001"));
  assert.equal(catalog.length, 0);
});

test("RL18 second user shares the ingested cache without a second fetch", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const a = await seedUser("share-a");
  const b = await seedUser("share-b");
  let fetches = 0;
  const client: LibraryPublicDataClient = {
    fetchPublic: async () => {
      fetches += 1;
      return {
        youtubeId: "UCRLING00000000000000002",
        kind: "channel",
        title: "Shared channel",
      };
    },
    listUploads: async () => {
      fetches += 1;
      return {
        uploadsPlaylistId: "UU2",
        videos: [
          {
            youtubeId: "RLINGvidSH01",
            kind: "video",
            title: "Shared upload",
            channelYoutubeId: "UCRLING00000000000000002",
          },
        ],
      };
    },
  };
  const itemA = await saveReference(db, a, {
    kind: "channel",
    url: "https://www.youtube.com/channel/UCRLING00000000000000002",
  });
  await ingestTrackedChannel(db, a, itemA.id, client);
  const firstFetches = fetches;
  const itemB = await saveReference(db, b, {
    kind: "channel",
    url: "https://www.youtube.com/channel/UCRLING00000000000000002",
  });
  const hydratedSkip = await ingestTrackedChannel(db, b, itemB.id, {
    fetchPublic: async () => {
      fetches += 1;
      throw new Error("should not refetch when cache is fresh");
    },
    listUploads: async () => {
      fetches += 1;
      throw new Error("should not refetch uploads when serving cache");
    },
  });
  const listed = await listDiscoveredVideosForChannels(db, ["UCRLING00000000000000002"]);
  assert.ok(listed.some((row) => row.title === "Shared upload"));
  assert.equal(hydratedSkip.skipped, "fresh_cache");
  assert.equal(hydratedSkip.fetched, false);
  assert.equal(fetches, firstFetches);
});


test("a failed uploads request remains due despite successful channel hydration", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("retry");
  const youtubeId = "UCRLING00000000000000003";
  const item = await saveReference(db, userId, { kind: "channel", url: `https://www.youtube.com/channel/${youtubeId}` });
  await assert.rejects(ingestTrackedChannel(db, userId, item.id, {
    fetchPublic: async () => ({ youtubeId, kind: "channel", title: "Cached channel" }),
    listUploads: async () => { throw new Error("temporary upload failure"); },
  }), /temporary upload failure/);
  const due = await listTrackedChannelsDueForIngest(db);
  assert.ok(due.some((row) => row.itemId === item.id), "hydration must not count as upload discovery");
});

test("ingest wheel reaches due channels after more than 160 fresh references", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("wheel");
  for (let i = 0; i < 161; i += 1) {
    const youtubeId = `UCRLINGW${String(i).padStart(16, "0")}`;
    const item = await saveReference(db, userId, { kind: "channel", url: `https://www.youtube.com/channel/${youtubeId}` });
    // The 30-a-day add cap is not under test here.
    await db.delete(schema.libraryAddUsage).where(eq(schema.libraryAddUsage.userId, userId));
    await db.update(schema.referenceItems).set({ updatedAt: new Date(1000 + i) }).where(eq(schema.referenceItems.id, item.id));
    if (i < 160) {
      await ingestTrackedChannel(db, userId, item.id, {
        fetchPublic: async () => ({ youtubeId, kind: "channel" }),
        listUploads: async () => ({ uploadsPlaylistId: null, videos: [] }),
      });
    } else {
      const due = await listTrackedChannelsDueForIngest(db);
      assert.ok(due.some((row) => row.itemId === item.id), "fresh rows must not hide later due channels");
    }
  }
});


test("successful empty discovery is shared, then refreshed independently of metadata TTL", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("empty-refresh");
  const youtubeId = "UCRLING00000000000000004";
  const item = await saveReference(db, userId, { kind: "channel", url: `https://www.youtube.com/channel/${youtubeId}` });
  let uploads = 0;
  const client: LibraryPublicDataClient = {
    fetchPublic: async () => ({ youtubeId, kind: "channel" }),
    listUploads: async () => { uploads += 1; return { uploadsPlaylistId: null, videos: [] }; },
  };
  await ingestTrackedChannel(db, userId, item.id, client);
  assert.equal((await ingestTrackedChannel(db, userId, item.id, client)).skipped, "fresh_cache");
  assert.equal(uploads, 1);
  await db.update(schema.youtubePublicCache).set({ uploadsFetchedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
    .where(eq(schema.youtubePublicCache.youtubeId, youtubeId));
  assert.ok((await listTrackedChannelsDueForIngest(db)).some((row) => row.itemId === item.id));
  await ingestTrackedChannel(db, userId, item.id, client);
  assert.equal(uploads, 2);
});

test("first track pulls 4 pages (200 uploads); refresh asks for 1", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("pages");
  const collection = await createCollection(db, userId, "Pages");
  const item = await saveReference(db, userId, {
    kind: "channel", url: "https://www.youtube.com/channel/UCRLING00000000000000009", collectionId: collection.id,
  });
  const pagesSeen: Array<number | undefined> = [];
  const base = fakeClient();
  const client: LibraryPublicDataClient = {
    fetchPublic: async () => ({ youtubeId: "UCRLING00000000000000009", kind: "channel", title: "P", snippetJson: { uploadsPlaylistId: "UURLING0009" } }),
    listUploads: async (input) => { pagesSeen.push(input.pages); return base.listUploads(input); },
  };
  await ingestTrackedChannel(db, userId, item.id, client);
  await db.update(schema.youtubePublicCache).set({ uploadsFetchedAt: new Date(Date.now() - 2 * 86_400_000) })
    .where(eq(schema.youtubePublicCache.youtubeId, "UCRLING00000000000000009"));
  await ingestTrackedChannel(db, userId, item.id, client);
  assert.deepEqual(pagesSeen, [4, 1]);
});

test("wheel limit from budget", () => {
  assert.deepEqual(wheelChannelLimit({ refreshOpen: true, otherRemaining: 10_000 }), { myChannelsOnly: false, limit: 400 });
  assert.deepEqual(wheelChannelLimit({ refreshOpen: true, otherRemaining: 2_400 }), { myChannelsOnly: false, limit: 400 });
  assert.deepEqual(wheelChannelLimit({ refreshOpen: true, otherRemaining: 600 }), { myChannelsOnly: false, limit: 100 });
  assert.deepEqual(wheelChannelLimit({ refreshOpen: false, otherRemaining: 600 }), { myChannelsOnly: true, limit: 100 });
});

test("my channels due first, and only My channels when refresh is paused", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("mine-first");
  const chess = await createCollection(db, userId, "Chess");
  const urls = [0, 1, 2].map((i) => `https://www.youtube.com/channel/UCRLMINE${String(i).padStart(14, "0")}${crypto.randomUUID().slice(0, 2)}`);
  const a = await saveReference(db, userId, { kind: "channel", url: urls[0]!, collectionId: chess.id });
  const b = await saveReference(db, userId, { kind: "channel", url: urls[1]!, collectionId: chess.id });
  const mine = await addToMyChannels(db, userId, urls[2]!);
  const ours = (rows: Array<{ itemId: string }>) => rows.map((row) => row.itemId).filter((id) => [a.id, b.id, mine.id].includes(id));
  const due = ours(await listTrackedChannelsDueForIngest(db, 500));
  assert.equal(due[0], mine.id);
  assert.deepEqual(ours(await listTrackedChannelsDueForIngest(db, 500, { myChannelsOnly: true })), [mine.id]);
});

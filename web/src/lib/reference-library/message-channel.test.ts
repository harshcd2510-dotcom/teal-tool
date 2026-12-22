import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq, like } from "drizzle-orm";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../db/schema.ts";
import { loadContextPack } from "./context-pack.ts";
import { prepareMessageChannel } from "./message-channel.ts";
import { listLibrary, type LibraryDb } from "./store.ts";
import { LIBRARY_DAILY_CHANNEL_ADDS, type LibraryPublicDataClient } from "./types.ts";
import { pacificDay } from "../youtube/pacific-day.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
config({ path: join(root, ".env.local") });
config({ path: join(root, ".env") });
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgres://teal:teal@localhost:5432/teal";
}

const CHANNEL = "UCMSGCH00000000000000001";
let sqlClient: ReturnType<typeof postgres> | null = null;
let db: LibraryDb;
let dbSkipReason: string | null = null;

function ready(t: TestContext): boolean {
  if (dbSkipReason) {
    t.skip(dbSkipReason);
    return false;
  }
  return true;
}

async function seedUser(label: string) {
  const id = crypto.randomUUID();
  await db.insert(schema.users).values({ id, email: `msgch-${label}-${id.slice(0, 8)}@teal.test`, name: label });
  return id;
}

before(async () => {
  try {
    sqlClient = postgres(process.env.DATABASE_URL!, { max: 1 });
    db = drizzle(sqlClient, { schema });
    await sqlClient`select 1`;
  } catch {
    if (sqlClient) await sqlClient.end({ timeout: 5 }).catch(() => undefined);
    sqlClient = null;
    dbSkipReason = "Postgres unreachable";
  }
});

after(async () => {
  if (!dbSkipReason) {
    await db.delete(schema.users).where(like(schema.users.email, "msgch-%@teal.test"));
    await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, "MSGCH%"));
    await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, "UCMSGCH%"));
  }
  if (sqlClient) await sqlClient.end({ timeout: 5 });
});

function fakeClient(calls: { channel: number; uploads: number }): LibraryPublicDataClient {
  return {
    fetchPublic: async () => {
      calls.channel += 1;
      return { youtubeId: CHANNEL, kind: "channel", title: "Rival Chess", snippetJson: { uploadsPlaylistId: "UUMSGCH" } };
    },
    listUploads: async () => {
      calls.uploads += 1;
      return {
        uploadsPlaylistId: "UUMSGCH",
        videos: [
          { youtubeId: "MSGCHvid001", kind: "video", title: "Sicilian traps that win fast", channelYoutubeId: CHANNEL, publishedAt: new Date(Date.now() - 3 * 86_400_000), viewCount: 9000 },
          { youtubeId: "MSGCHvid002", kind: "video", title: "Endgame basics", channelYoutubeId: CHANNEL, publishedAt: new Date(Date.now() - 9 * 86_400_000), viewCount: 1200 },
        ],
      };
    },
  };
}

test("a channel just for this message reaches the pack without joining Library", async (t) => {
  if (!ready(t)) return;
  const userId = await seedUser("a");
  const calls = { channel: 0, uploads: 0 };
  const out = await prepareMessageChannel(db, userId, CHANNEL, fakeClient(calls));
  assert.deepEqual(out, { youtubeId: CHANNEL, title: "Rival Chess" });
  assert.deepEqual(calls, { channel: 1, uploads: 1 });

  // Nothing was saved to the creator's Library; one of today's adds was used.
  const library = await listLibrary(db, userId);
  assert.equal(library.items.length, 0);
  const [usage] = await db.select().from(schema.libraryAddUsage).where(eq(schema.libraryAddUsage.userId, userId));
  assert.equal(usage?.count, 1);

  const pack = await loadContextPack(db, userId, { collectionIds: [], itemIds: [], youtubeChannelIds: [CHANNEL] }, "sicilian traps");
  assert.equal(pack.channels.length, 1);
  assert.equal(pack.channels[0]?.title, "Rival Chess");
  assert.ok(pack.hits.some((hit) => hit.title === "Sicilian traps that win fast"));
  assert.match(pack.brief, /Rival Chess/);

  // A second creator reading the same channel today hits the fresh cache: free, no YouTube calls.
  const other = await seedUser("b");
  await prepareMessageChannel(db, other, CHANNEL, fakeClient(calls));
  assert.deepEqual(calls, { channel: 1, uploads: 1 });
  assert.equal((await db.select().from(schema.libraryAddUsage).where(eq(schema.libraryAddUsage.userId, other))).length, 0);
});

test("an uncached message channel counts against the daily adds", async (t) => {
  if (!ready(t)) return;
  const userId = await seedUser("c");
  await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, "UCMSGCH%"));
  await db.insert(schema.libraryAddUsage).values({
    userId,
    day: pacificDay(new Date()),
    count: LIBRARY_DAILY_CHANNEL_ADDS,
  });
  await assert.rejects(prepareMessageChannel(db, userId, CHANNEL, fakeClient({ channel: 0, uploads: 0 })), /new channels today/);
});

test("an unknown channel id is ignored by the pack", async (t) => {
  if (!ready(t)) return;
  const userId = await seedUser("d");
  const pack = await loadContextPack(db, userId, { collectionIds: [], itemIds: [], youtubeChannelIds: ["UCMSGCH00000000000000999"] }, "x");
  assert.equal(pack.channels.length, 0);
  assert.equal(pack.brief, "");
});

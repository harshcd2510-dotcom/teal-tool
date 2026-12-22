import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { and, eq, like } from "drizzle-orm";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../db/schema.ts";
import { YoutubeQuotaError } from "../youtube/public-data.ts";
import { pacificDay, searchChannelsForTrack, searchQueryKey, type ChannelSearchDeps } from "./search.ts";
import type { LibraryDb } from "./store.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
config({ path: join(root, ".env.local") });
config({ path: join(root, ".env") });
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgres://teal:teal@localhost:5432/teal";
}

let sqlClient: ReturnType<typeof postgres> | null = null;
let db: LibraryDb;
let dbSkipReason: string | null = null;

function skipUnlessStoreReady(t: TestContext): boolean {
  if (dbSkipReason) {
    t.skip(dbSkipReason);
    return false;
  }
  return true;
}

async function seedUser(label: string) {
  const id = crypto.randomUUID();
  await db.insert(schema.users).values({ id, email: `rlsearch-${label}-${id.slice(0, 8)}@teal.test`, name: label });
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
    await db.delete(schema.users).where(like(schema.users.email, "rlsearch-%@teal.test"));
    await db.delete(schema.youtubeSearchCache).where(like(schema.youtubeSearchCache.queryKey, "channel:rlsearch%"));
    await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, "UCrlsearch%"));
  }
  if (sqlClient) await sqlClient.end({ timeout: 5 });
});

function deps(over: Partial<ChannelSearchDeps> = {}) {
  const calls = { byName: 0, byIds: 0, byHandle: 0, byVideoId: 0 };
  const d: ChannelSearchDeps = {
    byVideoId: async () => { calls.byVideoId += 1; return "UCrlsearchFromVideo"; },
    byName: async () => { calls.byName += 1; return ["UCrlsearch1"]; },
    byIds: async (ids) => { calls.byIds += 1; return ids.map((id) => ({ youtubeId: id, kind: "channel" as const, title: `T ${id}`, statisticsJson: { subscriberCount: 10 } })); },
    byHandle: async (h) => { calls.byHandle += 1; return { youtubeId: "UCrlsearchHandle", kind: "channel" as const, title: h }; },
    ...over,
  };
  return { d, calls };
}

test("RL34 pacific day and query key normalize", () => {
  assert.equal(pacificDay(new Date("2026-09-29T06:00:00Z")), "2026-09-28");
  assert.equal(searchQueryKey("  Chess   Coaching "), "channel:chess coaching");
});

test("RL34 @handle uses forHandle and never counts against the cap", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("handle");
  const { d, calls } = deps();
  const out = await searchChannelsForTrack(db, userId, "@rlsearchhandle", d);
  assert.equal(out.status, "ok");
  assert.deepEqual(calls, { byName: 0, byIds: 0, byHandle: 1, byVideoId: 0 });
  const usage = await db.select().from(schema.librarySearchUsage).where(eq(schema.librarySearchUsage.userId, userId));
  assert.equal(usage.length, 0);
});

test("RL34 name search caches per query; cache hits skip the API and the cap", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("cache");
  const { d, calls } = deps();
  const q = `rlsearch ${crypto.randomUUID().slice(0, 6)}`;
  const first = await searchChannelsForTrack(db, userId, q, d);
  const second = await searchChannelsForTrack(db, userId, q.toUpperCase(), d);
  assert.equal(first.status, "ok");
  assert.equal(second.status, "ok");
  // Same results; only a fresh name search reports searches left (a cache hit uses none).
  assert.deepEqual(second.status === "ok" && second.results, first.status === "ok" && first.results);
  assert.equal(first.status === "ok" && first.searchesLeft, 9);
  assert.equal(calls.byName, 1);
  const [usage] = await db.select().from(schema.librarySearchUsage).where(eq(schema.librarySearchUsage.userId, userId));
  assert.equal(usage?.count, 1);
});

test("10 name searches: the 11th uncached name search in a day is capped", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("cap");
  await db.insert(schema.librarySearchUsage).values({ userId, day: pacificDay(new Date()), count: 10 });
  const { d, calls } = deps();
  assert.deepEqual(await searchChannelsForTrack(db, userId, `rlsearch cap ${crypto.randomUUID()}`, d), { status: "capped" });
  assert.equal(calls.byName, 0);
});

test("RL34 quota exhaustion → resting; missing key → unavailable; short query → empty ok", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("quota");
  const { d } = deps({ byName: async () => { throw new YoutubeQuotaError(); } });
  assert.deepEqual(await searchChannelsForTrack(db, userId, `rlsearch quota ${crypto.randomUUID()}`, d), { status: "resting" });
  assert.deepEqual(await searchChannelsForTrack(db, userId, "anything", null), { status: "unavailable" });
  assert.deepEqual(await searchChannelsForTrack(db, userId, "ab", deps().d), { status: "ok", results: [] });
});

test("MINOR-2 concurrent searches cannot slip past the daily cap", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("race");
  await db.insert(schema.librarySearchUsage).values({ userId, day: pacificDay(new Date()), count: 9 });
  const { d, calls } = deps();
  const outs = await Promise.all(
    [1, 2, 3].map((i) => searchChannelsForTrack(db, userId, `rlsearch race ${i} ${crypto.randomUUID()}`, d)),
  );
  assert.equal(outs.filter((o) => o.status === "capped").length, 2);
  assert.equal(calls.byName, 1);
});

test("video link resolves to its channel", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("video");
  const { d, calls } = deps();
  const out = await searchChannelsForTrack(db, userId, "https://youtu.be/dQw4w9WgXcQ", d);
  assert.equal(out.status, "ok");
  assert.deepEqual(out.status === "ok" ? out.results.map((r) => r.youtubeId) : [], ["UCrlsearchFromVideo"]);
  assert.deepEqual(calls, { byName: 0, byIds: 1, byHandle: 0, byVideoId: 1 });
});

test("app guard: at 80 name searches app-wide today, uncached name search rests; links still work", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("guard");
  const day = pacificDay(new Date());
  const [before] = await db
    .select()
    .from(schema.youtubeQuotaUsage)
    .where(and(eq(schema.youtubeQuotaUsage.day, day), eq(schema.youtubeQuotaUsage.bucket, "search")));
  await db
    .insert(schema.youtubeQuotaUsage)
    .values({ day, bucket: "search", units: 80 })
    .onConflictDoUpdate({ target: [schema.youtubeQuotaUsage.day, schema.youtubeQuotaUsage.bucket], set: { units: 80 } });
  try {
    const { d, calls } = deps();
    assert.deepEqual(await searchChannelsForTrack(db, userId, `rlsearch guard ${crypto.randomUUID()}`, d), { status: "resting" });
    assert.equal(calls.byName, 0);
    assert.equal((await searchChannelsForTrack(db, userId, "@rlsearchguard", d)).status, "ok");
  } finally {
    await db
      .update(schema.youtubeQuotaUsage)
      .set({ units: before?.units ?? 0 })
      .where(and(eq(schema.youtubeQuotaUsage.day, day), eq(schema.youtubeQuotaUsage.bucket, "search")));
  }
});

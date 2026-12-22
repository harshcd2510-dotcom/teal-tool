import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { after, before, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { like } from "drizzle-orm";
import postgres from "postgres";
import { config } from "dotenv";
import * as schema from "../db/schema.ts";
import { listCollectionSuggestions, refreshCollectionSuggestions, type SuggestDeps } from "./suggest.ts";
import { ensureMyChannels } from "./my-channels.ts";
import { createCollection, saveReference, type LibraryDb } from "./store.ts";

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
  await db.insert(schema.users).values({ id, email: `rlsuggest-${label}-${id.slice(0, 8)}@teal.test`, name: label });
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
    await db.delete(schema.users).where(like(schema.users.email, "rlsuggest-%@teal.test"));
        await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, "UCSUG%"));
    await db.delete(schema.youtubeSearchCache).where(like(schema.youtubeSearchCache.queryKey, "channel:rlsuggest%"));
  }
  if (sqlClient) await sqlClient.end({ timeout: 5 });
});

const idFor = (h: string) => `UCSUG${h.replace(/^@/, "").toUpperCase().padEnd(19, "0")}`;
const snap = (id: string) => ({ youtubeId: id, kind: "channel" as const, title: `Name ${id}`, snippetJson: { customUrl: `@${id.toLowerCase()}` }, statisticsJson: { subscriberCount: 1000 } });

function suggestDeps(over: Partial<SuggestDeps> = {}) {
  const calls = { propose: 0, byName: 0 };
  const d: SuggestDeps = {
    propose: async () => { calls.propose += 1; return { topicQuery: "rlsuggest chess tutorials", candidates: ["a", "b", "ghost", "own", "tracked", "c", "d", "e", "f"].map((h) => ({ handle: `@${h}`, name: h })) }; },
    byHandles: async (handles) => handles.filter((h) => h !== "@ghost").map((h) => snap(idFor(h))),
    byName: async () => { calls.byName += 1; return ["UCSUGFALLBACK000000001"]; },
    byIds: async (ids) => ids.map(snap),
    ...over,
  };
  return { d, calls };
}

test("RL35 suggestions drop non-existent, own and already-tracked channels", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("verify");
  const collection = await createCollection(db, userId, "Chess");
  const trackedId = idFor("tracked");
  await saveReference(db, userId, { kind: "channel", url: `https://www.youtube.com/channel/${trackedId}`, collectionId: collection.id });
  const { d } = suggestDeps();
  const out = await refreshCollectionSuggestions(db, userId, collection.id, { identity: null, ownedChannelYoutubeIds: [idFor("own")] }, d);
  const ids = out.channels.map((c) => c.youtubeId);
  assert.equal(out.status, "ok");
  assert.ok(!ids.includes(trackedId));
  assert.ok(!ids.includes(idFor("own")));
  assert.ok(!ids.some((id) => id.includes("GHOST")));
  assert.equal(ids.length, 6, "a,b,c,d,e,f survive; ≥6 so no topic fallback");
  const listed = await listCollectionSuggestions(db, userId, collection.id);
  assert.deepEqual(listed.channels.map((c) => c.youtubeId), ids);
});

test("RL35 fewer than 6 verified → one topic search fallback", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("fallback");
  const collection = await createCollection(db, userId, "Tiny");
  const { d, calls } = suggestDeps({ byHandles: async () => [snap("UCSUGONLY00000000000001")] });
  const out = await refreshCollectionSuggestions(db, userId, collection.id, { identity: null, ownedChannelYoutubeIds: [] }, d);
  assert.equal(calls.byName, 1);
  assert.deepEqual(out.channels.map((c) => c.youtubeId).sort(), ["UCSUGFALLBACK000000001", "UCSUGONLY00000000000001"]);
});

test("RL35 refresh within 7 days returns stored list without calling the LLM", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("fresh");
  const collection = await createCollection(db, userId, "Fresh");
  const { d, calls } = suggestDeps();
  await refreshCollectionSuggestions(db, userId, collection.id, { identity: null, ownedChannelYoutubeIds: [] }, d);
  const again = await refreshCollectionSuggestions(db, userId, collection.id, { identity: null, ownedChannelYoutubeIds: [], force: true }, d);
  assert.equal(again.status, "fresh");
  assert.equal(calls.propose, 1);
});

test("RL35 other users cannot read or refresh my collection's suggestions", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const owner = await seedUser("owner");
  const other = await seedUser("other");
  const collection = await createCollection(db, owner, "Mine");
  await assert.rejects(listCollectionSuggestions(db, other, collection.id));
  await assert.rejects(refreshCollectionSuggestions(db, other, collection.id, { identity: null, ownedChannelYoutubeIds: [] }, suggestDeps().d));
});

test("FIX-I3 a suggested channel disappears from Suggested once it is tracked", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("aftertrack");
  const collection = await createCollection(db, userId, "After");
  const { d } = suggestDeps();
  const first = await refreshCollectionSuggestions(db, userId, collection.id, { identity: null, ownedChannelYoutubeIds: [] }, d);
  const picked = first.channels[0]!.youtubeId;
  await saveReference(db, userId, { kind: "channel", url: `https://www.youtube.com/channel/${picked}`, collectionId: collection.id });
  const listed = await listCollectionSuggestions(db, userId, collection.id);
  assert.ok(!listed.channels.some((c) => c.youtubeId === picked));
  const fresh = await refreshCollectionSuggestions(db, userId, collection.id, { identity: null, ownedChannelYoutubeIds: [] }, d);
  assert.equal(fresh.status, "fresh");
  assert.ok(!fresh.channels.some((c) => c.youtubeId === picked));
});

test("FIX-I4 an empty result still cools down (no repeated LLM + quota spend)", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("emptycool");
  const collection = await createCollection(db, userId, "Empty");
  const topic = `rlsuggest empty ${crypto.randomUUID().slice(0, 6)}`;
  const { d, calls } = suggestDeps({
    propose: async () => { calls.propose += 1; return { topicQuery: topic, candidates: [] }; },
    byHandles: async () => [],
    byName: async () => { calls.byName += 1; return []; },
  });
  await refreshCollectionSuggestions(db, userId, collection.id, { identity: null, ownedChannelYoutubeIds: [] }, d);
  const again = await refreshCollectionSuggestions(db, userId, collection.id, { identity: null, ownedChannelYoutubeIds: [] }, d);
  assert.equal(again.status, "fresh");
  assert.equal(calls.propose, 1);
  assert.equal(calls.byName, 1);
});

test("FIX-I4 the topic fallback search goes through the shared search cache", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("topiccache");
  const topic = `rlsuggest topic ${crypto.randomUUID().slice(0, 6)}`;
  const { d, calls } = suggestDeps({
    propose: async () => { calls.propose += 1; return { topicQuery: topic, candidates: [] }; },
    byHandles: async () => [],
  });
  const a = await createCollection(db, userId, "Topic A");
  const b = await createCollection(db, userId, "Topic B");
  await refreshCollectionSuggestions(db, userId, a.id, { identity: null, ownedChannelYoutubeIds: [] }, d);
  const second = await refreshCollectionSuggestions(db, userId, b.id, { identity: null, ownedChannelYoutubeIds: [] }, d);
  assert.equal(calls.byName, 1, "second collection hits youtube_search_cache");
  assert.deepEqual(second.channels.map((c) => c.youtubeId), ["UCSUGFALLBACK000000001"]);
});

test("My channels never gets suggestions of other creators' channels", async (t) => {
  if (!skipUnlessStoreReady(t)) return;
  const userId = await seedUser("mine");
  const mine = await ensureMyChannels(db, userId);
  const { d, calls } = suggestDeps();
  const out = await refreshCollectionSuggestions(db, userId, mine.id, { identity: null, ownedChannelYoutubeIds: [] }, d);
  assert.deepEqual(out, { status: "fresh", channels: [] });
  assert.deepEqual(calls, { propose: 0, byName: 0 });
});

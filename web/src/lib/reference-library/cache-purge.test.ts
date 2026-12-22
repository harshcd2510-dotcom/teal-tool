import assert from "node:assert/strict";
import test, { after, before, type TestContext } from "node:test";
import { eq, like } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { functions } from "@/inngest/functions";
import { youtubeCachePurgeDaily } from "@/inngest/functions/cache-purge";
import { purgeExpiredYoutubeCache } from "./cache-purge.ts";

const NOW = new Date("2026-10-03T12:00:00.000Z");
const PREFIX = "T11purge";

let dbSkipReason: string | null = null;
const userIds: string[] = [];

function skipUnlessReady(t: TestContext): boolean {
  if (dbSkipReason) {
    t.skip(dbSkipReason);
    return false;
  }
  return true;
}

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

before(async () => {
  try {
    const db = getDb();
    await db.execute(`select 1`);
    const tables = (await db.execute(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('youtube_public_cache', 'youtube_search_cache', 'library_search_usage', 'user')
    `)) as unknown as Array<{ table_name: string }>;
    const found = new Set(tables.map((r) => r.table_name));
    const missing = ["youtube_public_cache", "youtube_search_cache", "library_search_usage", "user"].filter(
      (name) => !found.has(name),
    );
    if (missing.length > 0) dbSkipReason = `schema not migrated, missing tables: ${missing.join(", ")}`;
  } catch (error) {
    if (isUnreachablePostgres(error)) {
      dbSkipReason = "Postgres unreachable";
      return;
    }
    throw error;
  }
});

after(async () => {
  if (dbSkipReason) return;
  const db = getDb();
  if (userIds.length > 0) {
    await db.delete(schema.users).where(like(schema.users.email, `${PREFIX}-%@teal.test`));
  }
  await db.delete(schema.youtubePublicCache).where(like(schema.youtubePublicCache.youtubeId, `${PREFIX}%`));
  await db.delete(schema.youtubeSearchCache).where(like(schema.youtubeSearchCache.queryKey, `${PREFIX}%`));
});

test("youtubeCachePurgeDaily is registered at 05:00 UTC", () => {
  assert.ok(functions.includes(youtubeCachePurgeDaily));
  const triggers = (youtubeCachePurgeDaily as unknown as { opts: { triggers: Array<{ cron?: string }> } }).opts
    .triggers;
  assert.equal(triggers[0]?.cron, "0 5 * * *");
});

test("expired cache rows go, fresh rows stay, usage 31 days old goes and 29 stays", async (t) => {
  if (!skipUnlessReady(t)) return;
  const db = getDb();
  const userId = crypto.randomUUID();
  userIds.push(userId);
  await db.insert(schema.users).values({
    id: userId,
    email: `${PREFIX}-${userId.slice(0, 8)}@teal.test`,
    name: "t11-purge",
  });

  await db.insert(schema.youtubePublicCache).values([
    {
      youtubeId: `${PREFIX}VidExp`,
      kind: "video",
      title: "expired public",
      fetchedAt: new Date("2026-09-01T00:00:00.000Z"),
      expiresAt: new Date(NOW.getTime() - 1000),
    },
    {
      youtubeId: `${PREFIX}VidFresh`,
      kind: "video",
      title: "fresh public",
      fetchedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 7 * 86_400_000),
    },
  ]);
  await db.insert(schema.youtubeSearchCache).values([
    {
      queryKey: `${PREFIX}:expired`,
      resultJson: [{ youtubeId: "x" }],
      fetchedAt: new Date("2026-09-20T00:00:00.000Z"),
      expiresAt: new Date(NOW.getTime() - 1000),
    },
    {
      queryKey: `${PREFIX}:fresh`,
      resultJson: [{ youtubeId: "y" }],
      fetchedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 7 * 86_400_000),
    },
  ]);
  await db.insert(schema.librarySearchUsage).values([
    { userId, day: "2026-09-02", count: 4 },
    { userId, day: "2026-09-04", count: 2 },
  ]);

  const counts = await purgeExpiredYoutubeCache(NOW);
  assert.equal(counts.publicCache, 1);
  assert.equal(counts.searchCache, 1);
  assert.equal(counts.searchUsage, 1);

  const publicLeft = await db
    .select({ youtubeId: schema.youtubePublicCache.youtubeId })
    .from(schema.youtubePublicCache)
    .where(like(schema.youtubePublicCache.youtubeId, `${PREFIX}%`));
  assert.deepEqual(
    publicLeft.map((r) => r.youtubeId).sort(),
    [`${PREFIX}VidFresh`],
  );

  const searchLeft = await db
    .select({ queryKey: schema.youtubeSearchCache.queryKey })
    .from(schema.youtubeSearchCache)
    .where(like(schema.youtubeSearchCache.queryKey, `${PREFIX}%`));
  assert.deepEqual(
    searchLeft.map((r) => r.queryKey).sort(),
    [`${PREFIX}:fresh`],
  );

  const usageLeft = await db
    .select({ day: schema.librarySearchUsage.day, count: schema.librarySearchUsage.count })
    .from(schema.librarySearchUsage)
    .where(eq(schema.librarySearchUsage.userId, userId));
  assert.deepEqual(usageLeft, [{ day: "2026-09-04", count: 2 }]);

  const second = await purgeExpiredYoutubeCache(NOW);
  assert.deepEqual(second, { publicCache: 0, searchCache: 0, searchUsage: 0 });
});

test("daily YouTube cache purge step is named purge-expired", async (t) => {
  if (!skipUnlessReady(t)) return;
  const names: string[] = [];
  const handler = youtubeCachePurgeDaily["fn"] as (input: {
    step: { run: <T>(name: string, fn: () => Promise<T>) => Promise<T> };
  }) => Promise<unknown>;
  const result = await handler({
    step: {
      run: async (name, fn) => {
        names.push(name);
        return fn();
      },
    },
  });
  assert.deepEqual(names, ["purge-expired"]);
  assert.ok(result !== null && typeof result === "object");
  const counts = result as { publicCache: number; searchCache: number; searchUsage: number };
  assert.equal(typeof counts.publicCache, "number");
  assert.equal(typeof counts.searchCache, "number");
  assert.equal(typeof counts.searchUsage, "number");
});

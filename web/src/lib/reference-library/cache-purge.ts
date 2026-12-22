import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";

/** Cap each DELETE so a large expired set cannot hold one lock for the whole table. */
export const YOUTUBE_CACHE_PURGE_BATCH_SIZE = 5_000;

/** library_search_usage is not YouTube API data; 30 days matches the public-cache TTL. */
const SEARCH_USAGE_KEEP_DAYS = 30;
const DAY_MS = 86_400_000;

export type YoutubeCachePurgeCounts = {
  publicCache: number;
  searchCache: number;
  searchUsage: number;
};

/** Same Pacific YYYY-MM-DD as `pacificDay` in search.ts — that is how `library_search_usage.day` is written. */
function pacificYmd(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

async function deleteExpiredBatches(
  table: "youtube_public_cache" | "youtube_search_cache" | "library_search_usage",
  predicate: ReturnType<typeof sql>,
): Promise<number> {
  const db = getDb();
  const ident = sql.identifier(table);
  let total = 0;
  for (;;) {
    const rows = (await db.execute(sql`
      DELETE FROM ${ident}
      WHERE ctid IN (
        SELECT ctid FROM ${ident}
        WHERE ${predicate}
        LIMIT ${sql.raw(String(YOUTUBE_CACHE_PURGE_BATCH_SIZE))}
      )
      RETURNING ctid
    `)) as unknown as unknown[];
    const n = Array.isArray(rows) ? rows.length : 0;
    total += n;
    if (n < YOUTUBE_CACHE_PURGE_BATCH_SIZE) return total;
  }
}

/**
 * Delete expired shared YouTube cache rows (refresh-or-delete ≤ 30 days) and stale search-usage
 * counters. Batched; one run never deletes more than YOUTUBE_CACHE_PURGE_BATCH_SIZE per statement.
 */
export async function purgeExpiredYoutubeCache(now = new Date()): Promise<YoutubeCachePurgeCounts> {
  // postgres-js via drizzle `sql` cannot bind a Date; ISO text is timestamptz-comparable.
  const at = now.toISOString();
  const publicCache = await deleteExpiredBatches(
    "youtube_public_cache",
    sql`expires_at < ${at}`,
  );
  const searchCache = await deleteExpiredBatches(
    "youtube_search_cache",
    sql`expires_at < ${at}`,
  );
  // `library_search_usage.day` is text YYYY-MM-DD (Pacific calendar day), not date/timestamptz.
  // Lexicographic `<` is chronological for that format. Cutoff is the Pacific day 30 days before
  // `now`; rows with day < cutoff are older than 30 days (31-day-old rows go, 29-day-old stay).
  const keepFromDay = pacificYmd(new Date(now.getTime() - SEARCH_USAGE_KEEP_DAYS * DAY_MS));
  const searchUsage = await deleteExpiredBatches("library_search_usage", sql`day < ${keepFromDay}`);
  return { publicCache, searchCache, searchUsage };
}

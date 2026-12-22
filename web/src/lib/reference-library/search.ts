import { and, eq, gt, sql } from "drizzle-orm";
import { pacificDay, quotaGate } from "@/lib/youtube/quota";
import * as schema from "../db/schema.ts";
import { channelSearchResultFromSnapshot, YoutubeQuotaError } from "../youtube/public-data.ts";
import { parseYoutubeIdentity } from "./parse-youtube.ts";
import { putPublicCache, type LibraryDb } from "./store.ts";
import type { ChannelSearchResult, YoutubePublicSnapshot } from "./types.ts";

/** Uncached name searches (100 quota units each) per user per Pacific day. */
export const LIBRARY_DAILY_NAME_SEARCHES = 10;
const SEARCH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const HANDLE = /^@[\w.-]{2,}$/;

export type ChannelSearchDeps = {
  byName: (query: string) => Promise<string[]>;
  byIds: (ids: string[]) => Promise<YoutubePublicSnapshot[]>;
  byHandle: (handle: string) => Promise<YoutubePublicSnapshot | null>;
  /** A video's channel id (one videos.list call), so a pasted video link adds its channel. */
  byVideoId: (videoId: string) => Promise<string | null>;
};

export type ChannelSearchOutcome =
  | { status: "ok"; results: ChannelSearchResult[]; searchesLeft?: number }
  | { status: "capped" }
  | { status: "resting" }
  | { status: "unavailable" };

/** YouTube quota resets at Pacific midnight, so the cap follows the same day. */
export { pacificDay };

export function searchQueryKey(query: string): string {
  return `channel:${query.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

async function lookupDirect(trimmed: string, deps: ChannelSearchDeps): Promise<YoutubePublicSnapshot | null | undefined> {
  if (HANDLE.test(trimmed)) return deps.byHandle(trimmed.slice(1));
  if (!/youtube\.com|youtu\.be|^UC[\w-]{22}$/i.test(trimmed)) return undefined;
  const parsed = parseYoutubeIdentity(trimmed);
  if (parsed?.entity === "video" && parsed.youtubeId) {
    const channelId = await deps.byVideoId(parsed.youtubeId);
    return channelId ? ((await deps.byIds([channelId]))[0] ?? null) : null;
  }
  if (parsed?.entity !== "channel") return undefined;
  if (parsed.youtubeId) return (await deps.byIds([parsed.youtubeId]))[0] ?? null;
  return parsed.handle ? deps.byHandle(parsed.handle) : null;
}

export async function searchChannelsForTrack(
  db: LibraryDb,
  userId: string,
  query: string,
  deps: ChannelSearchDeps | null,
  at: Date = new Date(),
): Promise<ChannelSearchOutcome> {
  if (!deps) return { status: "unavailable" };
  const trimmed = query.trim();
  try {
    const direct = await lookupDirect(trimmed, deps);
    if (direct !== undefined) {
      if (direct) await putPublicCache(db, direct);
      return { status: "ok", results: direct ? [channelSearchResultFromSnapshot(direct)] : [] };
    }
    if (trimmed.length < 3) return { status: "ok", results: [] };

    const key = searchQueryKey(trimmed);
    const [cached] = await db
      .select()
      .from(schema.youtubeSearchCache)
      .where(and(eq(schema.youtubeSearchCache.queryKey, key), gt(schema.youtubeSearchCache.expiresAt, at)))
      .limit(1);
    if (cached) return { status: "ok", results: cached.resultJson as ChannelSearchResult[] };
    // App-wide: keep search.list headroom for everyone; links and @handles above still work.
    if (!(await quotaGate(at)).searchOpen) return { status: "resting" };

    // Reserve a slot atomically before paying for the search, so concurrent requests can't exceed the cap.
    const reserved = await db
      .insert(schema.librarySearchUsage)
      .values({ userId, day: pacificDay(at), count: 1 })
      .onConflictDoUpdate({
        target: [schema.librarySearchUsage.userId, schema.librarySearchUsage.day],
        set: { count: sql`${schema.librarySearchUsage.count} + 1` },
        setWhere: sql`${schema.librarySearchUsage.count} < ${LIBRARY_DAILY_NAME_SEARCHES}`,
      })
      .returning({ count: schema.librarySearchUsage.count });
    if (reserved.length === 0) return { status: "capped" };

    const ids = await deps.byName(trimmed);
    const snaps = ids.length ? await deps.byIds(ids) : [];
    for (const snap of snaps) await putPublicCache(db, snap);
    const order = new Map(ids.map((id, i) => [id, i]));
    const results = snaps
      .map(channelSearchResultFromSnapshot)
      .sort((a, b) => (order.get(a.youtubeId) ?? 0) - (order.get(b.youtubeId) ?? 0));
    const expiresAt = new Date(at.getTime() + SEARCH_TTL_MS);
    await db
      .insert(schema.youtubeSearchCache)
      .values({ queryKey: key, resultJson: results, fetchedAt: at, expiresAt })
      .onConflictDoUpdate({
        target: schema.youtubeSearchCache.queryKey,
        set: { resultJson: results, fetchedAt: at, expiresAt },
      });
    return { status: "ok", results, searchesLeft: Math.max(0, LIBRARY_DAILY_NAME_SEARCHES - (reserved[0]?.count ?? 0)) };
  } catch (error) {
    if (error instanceof YoutubeQuotaError) return { status: "resting" };
    throw error;
  }
}

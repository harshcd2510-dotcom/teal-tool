import { eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { safeErrorDetail } from "@/lib/log/safe-error";
import {
  listMineVideosSearch,
  listPlaylistItems,
  listVideos,
} from "@/lib/youtube/client";

export type CatalogKind = "regular" | "short" | "livestream" | "replay" | "scheduled";
export type VideoVisibility = "public" | "unlisted" | "private";

const SHORT_MAX_S = 180;
const PERSIST_DELETE_CHUNK = 100;
/** search.list costs 100 quota units per page. Playlist remains the full catalog. */
export const SEARCH_SUPPLEMENT_MAX_PAGES = 10;

/** The capped hold/retention queue must take the newest uploads, not whatever order Postgres returns. */
export function newestCatalogFirst() {
  return sql`${schema.youtubeVideos.publishedAt} desc nulls last, ${schema.youtubeVideos.youtubeVideoId} asc`;
}

export function emptyKindCounts(): Record<CatalogKind, number> {
  return {
    regular: 0,
    short: 0,
    livestream: 0,
    replay: 0,
    scheduled: 0,
  };
}

export function mergeKindCounts(
  left: Record<CatalogKind, number>,
  right: Record<CatalogKind, number>,
) {
  const merged = emptyKindCounts();
  for (const kind of Object.keys(merged) as CatalogKind[]) {
    merged[kind] = (left[kind] ?? 0) + (right[kind] ?? 0);
  }
  return merged;
}

export function parseDurationS(iso?: string) {
  if (!iso) return null;
  if (iso === "P0D" || iso === "PT0S") return 0;
  // ISO 8601 as YouTube sends it: P[nD]T[nH][nM][nS]. Anything else (e.g. a bare "PT") is unknown.
  const match = iso.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match || match.slice(1).every((part) => part === undefined)) return null;
  return Number(match[1] ?? 0) * 86400 + Number(match[2] ?? 0) * 3600 + Number(match[3] ?? 0) * 60 + Number(match[4] ?? 0);
}

export function normalizeVisibility(raw?: string | null): VideoVisibility {
  if (raw === "unlisted" || raw === "private") return raw;
  return "public";
}

export type YoutubeVideoResource = {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    publishedAt?: string;
    liveBroadcastContent?: string;
    thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
  };
  contentDetails?: { duration?: string };
  status?: { privacyStatus?: string };
  statistics?: { viewCount?: string };
  liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string; scheduledStartTime?: string };
};

export type PlaylistItemsPage = {
  items?: Array<{ contentDetails?: { videoId?: string } }>;
  nextPageToken?: string;
  pageInfo?: { totalResults?: number };
};

export type SearchListPage = {
  items?: Array<{ id?: { videoId?: string } }>;
  nextPageToken?: string;
  pageInfo?: { totalResults?: number };
};

export function videoIdsFromPlaylistPage(page: PlaylistItemsPage) {
  const ids: string[] = [];
  for (const item of page.items ?? []) {
    const id = item.contentDetails?.videoId;
    if (id) ids.push(id);
  }
  return {
    ids,
    nextPageToken: page.nextPageToken,
    reportedTotal: Number(page.pageInfo?.totalResults ?? 0),
  };
}

export function videoIdsFromSearchPage(page: SearchListPage) {
  const ids: string[] = [];
  for (const item of page.items ?? []) {
    const id = item.id?.videoId;
    if (id) ids.push(id);
  }
  return {
    ids,
    nextPageToken: page.nextPageToken,
    reportedTotal: Number(page.pageInfo?.totalResults ?? 0),
  };
}

export function classifyYoutubeItem(item: YoutubeVideoResource): CatalogKind {
  const live = item.snippet?.liveBroadcastContent ?? "none";
  const details = item.liveStreamingDetails;
  const durationS = parseDurationS(item.contentDetails?.duration);

  if (live === "live") return "livestream";
  if (details?.actualStartTime && !details.actualEndTime && live !== "none") return "livestream";
  if (live === "upcoming") return "scheduled";
  if (details?.actualStartTime || details?.actualEndTime) return "replay";
  if (durationS != null && durationS > 0 && durationS <= SHORT_MAX_S) return "short";
  return "regular";
}

export async function collectAccessibleVideoIds(
  accessToken: string,
  uploadsPlaylistId: string,
) {
  const ids = new Set<string>();
  let pageToken: string | undefined;
  let lastToken: string | undefined;
  let playlistPages = 0;
  let playlistReportedTotal: number | null = null;

  do {
    const page = await listPlaylistItems(accessToken, uploadsPlaylistId, pageToken);
    const parsed = videoIdsFromPlaylistPage(page);
    playlistPages += 1;
    if (playlistReportedTotal == null) playlistReportedTotal = parsed.reportedTotal;
    for (const id of parsed.ids) ids.add(id);
    if (parsed.nextPageToken && parsed.nextPageToken === lastToken) break;
    lastToken = parsed.nextPageToken;
    pageToken = parsed.nextPageToken;
  } while (pageToken);

  let searchPages = 0;
  let searchReportedTotal: number | null = null;
  let searchFailed = false;
  let searchCapped = false;
  try {
    pageToken = undefined;
    lastToken = undefined;
    do {
      const page = await listMineVideosSearch(accessToken, pageToken);
      const parsed = videoIdsFromSearchPage(page);
      searchPages += 1;
      if (searchReportedTotal == null) searchReportedTotal = parsed.reportedTotal;
      for (const id of parsed.ids) ids.add(id);
      if (parsed.nextPageToken && parsed.nextPageToken === lastToken) break;
      lastToken = parsed.nextPageToken;
      pageToken = parsed.nextPageToken;
      if (pageToken && searchPages >= SEARCH_SUPPLEMENT_MAX_PAGES) {
        searchCapped = true;
        break;
      }
    } while (pageToken);
  } catch (error) {
    searchFailed = true;
    console.error("search.list forMine supplement failed", safeErrorDetail(error));
  }

  return {
    ids: [...ids],
    playlistPages,
    playlistReportedTotal,
    searchPages,
    searchReportedTotal,
    searchFailed,
    searchCapped,
  };
}

export async function fetchVideoResources(accessToken: string, ids: string[]) {
  const items: YoutubeVideoResource[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const payload = await listVideos(accessToken, ids.slice(i, i + 50));
    items.push(...((payload.items ?? []) as YoutubeVideoResource[]));
  }
  return items;
}

export async function persistCatalogItems(channelId: string, items: YoutubeVideoResource[]) {
  const db = getDb();
  const seen = new Set<string>();
  const counts = emptyKindCounts();

  for (const item of items) {
    if (!item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    const kind = classifyYoutubeItem(item);
    counts[kind] += 1;
    const durationS = parseDurationS(item.contentDetails?.duration);
    const visibility = normalizeVisibility(item.status?.privacyStatus);
    const values = {
      channelId,
      youtubeVideoId: item.id,
      title: item.snippet?.title ?? "",
      description: item.snippet?.description ?? null,
      thumbUrl:
        item.snippet?.thumbnails?.high?.url ??
        item.snippet?.thumbnails?.medium?.url ??
        item.snippet?.thumbnails?.default?.url ??
        null,
      publishedAt: item.snippet?.publishedAt ? new Date(item.snippet.publishedAt) : null,
      durationS,
      privacyStatus: item.status?.privacyStatus ?? visibility,
      visibility,
      catalogKind: kind,
      liveBroadcastContent: item.snippet?.liveBroadcastContent ?? null,
      liveStartedAt: item.liveStreamingDetails?.actualStartTime
        ? new Date(item.liveStreamingDetails.actualStartTime)
        : null,
      liveEndedAt: item.liveStreamingDetails?.actualEndTime
        ? new Date(item.liveStreamingDetails.actualEndTime)
        : null,
      viewCount: item.statistics?.viewCount ? Number(item.statistics.viewCount) : null,
      metadataFetchedAt: new Date(),
    };

    await db
      .insert(schema.youtubeVideos)
      .values(values)
      .onConflictDoUpdate({
        target: [schema.youtubeVideos.channelId, schema.youtubeVideos.youtubeVideoId],
        set: {
          title: values.title,
          description: values.description,
          thumbUrl: values.thumbUrl,
          publishedAt: values.publishedAt,
          durationS: values.durationS,
          privacyStatus: values.privacyStatus,
          visibility: values.visibility,
          catalogKind: values.catalogKind,
          liveBroadcastContent: values.liveBroadcastContent,
          liveStartedAt: values.liveStartedAt,
          liveEndedAt: values.liveEndedAt,
          viewCount: values.viewCount,
          metadataFetchedAt: values.metadataFetchedAt,
        },
      });
  }

  return { upserted: seen.size, counts };
}

export async function pruneCatalogMissing(channelId: string, keepYoutubeIds: string[]) {
  const db = getDb();
  const keep = new Set(keepYoutubeIds);
  const rows = await db
    .select({ id: schema.youtubeVideos.id, youtubeVideoId: schema.youtubeVideos.youtubeVideoId })
    .from(schema.youtubeVideos)
    .where(eq(schema.youtubeVideos.channelId, channelId));
  const staleIds = rows.filter((row) => !keep.has(row.youtubeVideoId)).map((row) => row.id);

  for (let i = 0; i < staleIds.length; i += PERSIST_DELETE_CHUNK) {
    const chunk = staleIds.slice(i, i + PERSIST_DELETE_CHUNK);
    await db.delete(schema.youtubeVideos).where(inArray(schema.youtubeVideos.id, chunk));
  }

  return staleIds.length;
}

export async function persistCatalog(channelId: string, items: YoutubeVideoResource[]) {
  const persisted = await persistCatalogItems(channelId, items);
  const keepIds = items.map((item) => item.id).filter(Boolean);
  const removed = await pruneCatalogMissing(channelId, keepIds);
  return { ...persisted, removed };
}

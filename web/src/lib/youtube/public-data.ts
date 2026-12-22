import "server-only";

import { recordQuota } from "@/lib/youtube/quota";
import type {
  ChannelSearchResult,
  ChannelUploadsPage,
  LibraryPublicDataClient,
  YoutubePublicFetcher,
  YoutubePublicSnapshot,
} from "@/lib/reference-library/types";

const DATA = "https://www.googleapis.com/youtube/v3";
const FETCH_TIMEOUT_MS = 15_000;
/** Upload pages one call may pull: 4 × 50 = the 200-video window for a first track. */
const MAX_UPLOAD_PAGES = 4;

function parseDurationS(iso?: string) {
  if (!iso) return null;
  if (iso === "P0D" || iso === "PT0S") return 0;
  const match = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return null;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}

export function youtubeDataApiKey(): string | null {
  const key = process.env.YOUTUBE_DATA_API_KEY?.trim();
  return key || null;
}

type ChannelsList = {
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      description?: string;
      customUrl?: string;
      thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
    };
    contentDetails?: { relatedPlaylists?: { uploads?: string } };
    statistics?: { viewCount?: string; subscriberCount?: string; videoCount?: string; hiddenSubscriberCount?: boolean };
  }>;
};

type PlaylistItemsList = {
  items?: Array<{
    contentDetails?: { videoId?: string };
    status?: { privacyStatus?: string };
  }>;
  nextPageToken?: string;
};

type VideosList = {
  items?: Array<{
    id?: string;
    snippet?: {
      title?: string;
      description?: string;
      publishedAt?: string;
      channelId?: string;
      channelTitle?: string;
      thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
    };
    contentDetails?: { duration?: string };
    status?: { privacyStatus?: string };
    statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
  }>;
};

export class YoutubeQuotaError extends Error {
  constructor() {
    super("YouTube Data API quota exceeded");
    this.name = "YoutubeQuotaError";
  }
}

const num = (value?: string) => (value != null && value !== "" ? Number(value) : null);

/** Throws YoutubeQuotaError for a 403 quota response; other failures throw a plain Error. */
export async function assertYoutubeOk(res: Response): Promise<void> {
  if (res.ok) return;
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as { error?: { errors?: Array<{ reason?: string }> } } | null;
    const reasons = body?.error?.errors?.map((row) => row.reason) ?? [];
    if (reasons.includes("quotaExceeded") || reasons.includes("dailyLimitExceeded")) throw new YoutubeQuotaError();
  }
  throw new Error(`YouTube Data API ${res.status}`);
}

async function dataApiGet<T>(pathAndQuery: string, apiKey: string): Promise<T> {
  const url = pathAndQuery.includes("?")
    ? `${DATA}/${pathAndQuery}&key=${encodeURIComponent(apiKey)}`
    : `${DATA}/${pathAndQuery}?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  // Google charges the call whatever it returns.
  // Awaited (recordQuota never throws), so a serverless freeze after the response cannot drop it.
  await recordQuota("other");
  await assertYoutubeOk(res);
  return (await res.json()) as T;
}

function thumbFrom(snippet: { thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } } } | undefined) {
  return snippet?.thumbnails?.high?.url ?? snippet?.thumbnails?.medium?.url ?? snippet?.thumbnails?.default?.url ?? null;
}

function channelSnapshot(item: NonNullable<ChannelsList["items"]>[number]): YoutubePublicSnapshot | null {
  if (!item.id) return null;
  return {
    youtubeId: item.id,
    kind: "channel",
    title: item.snippet?.title ?? null,
    description: item.snippet?.description ?? null,
    thumbUrl: thumbFrom(item.snippet),
    channelTitle: item.snippet?.title ?? null,
    channelYoutubeId: item.id,
    publishedAt: null,
    durationS: null,
    viewCount: num(item.statistics?.viewCount),
    snippetJson: {
      title: item.snippet?.title ?? null,
      customUrl: item.snippet?.customUrl ?? null,
      uploadsPlaylistId: item.contentDetails?.relatedPlaylists?.uploads ?? null,
    },
    statisticsJson: item.statistics
      ? {
          viewCount: item.statistics.viewCount ?? null,
          subscriberCount: item.statistics.hiddenSubscriberCount ? null : num(item.statistics.subscriberCount),
          videoCount: num(item.statistics.videoCount),
          hiddenSubscriberCount: Boolean(item.statistics.hiddenSubscriberCount),
        }
      : null,
  };
}

function videoSnapshot(item: NonNullable<VideosList["items"]>[number]): YoutubePublicSnapshot | null {
  if (!item.id) return null;
  if (item.status?.privacyStatus && item.status.privacyStatus !== "public") return null;
  return {
    youtubeId: item.id,
    kind: "video",
    title: item.snippet?.title ?? null,
    description: item.snippet?.description ?? null,
    thumbUrl: thumbFrom(item.snippet),
    channelTitle: item.snippet?.channelTitle ?? null,
    channelYoutubeId: item.snippet?.channelId ?? null,
    publishedAt: item.snippet?.publishedAt ? new Date(item.snippet.publishedAt) : null,
    durationS: parseDurationS(item.contentDetails?.duration),
    viewCount: num(item.statistics?.viewCount),
    snippetJson: {
      title: item.snippet?.title ?? null,
      channelId: item.snippet?.channelId ?? null,
      channelTitle: item.snippet?.channelTitle ?? null,
      publishedAt: item.snippet?.publishedAt ?? null,
    },
    statisticsJson: item.statistics
      ? { viewCount: item.statistics.viewCount ?? null, likeCount: num(item.statistics.likeCount), commentCount: num(item.statistics.commentCount) }
      : null,
  };
}

export async function fetchPublicYoutubeMetadata(
  input: {
    kind: "channel" | "video";
    youtubeId: string | null;
    handle?: string | null;
  },
  apiKey = youtubeDataApiKey(),
): Promise<YoutubePublicSnapshot | null> {
  if (!apiKey) return null;
  if (input.kind === "video") {
    if (!input.youtubeId) return null;
    const json = await dataApiGet<VideosList>(
      `videos?part=snippet,contentDetails,statistics,status&id=${encodeURIComponent(input.youtubeId)}`,
      apiKey,
    );
    const item = json.items?.[0];
    return item ? videoSnapshot(item) : null;
  }

  let json: ChannelsList;
  if (input.youtubeId) {
    json = await dataApiGet<ChannelsList>(
      `channels?part=snippet,contentDetails,statistics&id=${encodeURIComponent(input.youtubeId)}`,
      apiKey,
    );
  } else if (input.handle) {
    const handle = input.handle.replace(/^@/, "");
    json = await dataApiGet<ChannelsList>(
      `channels?part=snippet,contentDetails,statistics&forHandle=${encodeURIComponent(handle)}`,
      apiKey,
    );
  } else {
    return null;
  }
  const item = json.items?.[0];
  return item ? channelSnapshot(item) : null;
}

export async function listPublicChannelUploads(
  input: { channelYoutubeId: string; uploadsPlaylistId?: string | null; pages?: number },
  apiKey = youtubeDataApiKey(),
  pageSize = 50,
): Promise<ChannelUploadsPage | null> {
  if (!apiKey) return null;
  let uploadsPlaylistId = input.uploadsPlaylistId ?? null;
  if (!uploadsPlaylistId) {
    const channel = await fetchPublicYoutubeMetadata(
      { kind: "channel", youtubeId: input.channelYoutubeId },
      apiKey,
    );
    const fromSnippet = channel?.snippetJson && typeof channel.snippetJson === "object"
      ? (channel.snippetJson as { uploadsPlaylistId?: string | null }).uploadsPlaylistId
      : null;
    uploadsPlaylistId = fromSnippet ?? null;
    if (!uploadsPlaylistId) return { uploadsPlaylistId: null, videos: [] };
  }

  const pages = Math.max(1, Math.min(MAX_UPLOAD_PAGES, input.pages ?? 1));
  const ids: string[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < pages; page += 1) {
    const playlist = await dataApiGet<PlaylistItemsList>(
      `playlistItems?part=contentDetails,status&playlistId=${encodeURIComponent(uploadsPlaylistId)}&maxResults=${Math.min(50, pageSize)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`,
      apiKey,
    );
    ids.push(
      ...(playlist.items ?? [])
        .filter((row) => !row.status?.privacyStatus || row.status.privacyStatus === "public")
        .map((row) => row.contentDetails?.videoId)
        .filter((id): id is string => Boolean(id)),
    );
    pageToken = playlist.nextPageToken;
    if (!pageToken) break;
  }
  if (ids.length === 0) return { uploadsPlaylistId, videos: [] };

  const videos: YoutubePublicSnapshot[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const videosJson = await dataApiGet<VideosList>(
      `videos?part=snippet,contentDetails,statistics,status&id=${encodeURIComponent(ids.slice(i, i + 50).join(","))}`,
      apiKey,
    );
    videos.push(...(videosJson.items ?? []).map(videoSnapshot).filter((row): row is YoutubePublicSnapshot => Boolean(row)));
  }
  return { uploadsPlaylistId, videos };
}

export async function fetchChannelsByIds(ids: string[], apiKey = youtubeDataApiKey()): Promise<YoutubePublicSnapshot[]> {
  if (!apiKey) return [];
  const unique = [...new Set(ids.filter(Boolean))].slice(0, 50);
  if (unique.length === 0) return [];
  const json = await dataApiGet<ChannelsList>(
    `channels?part=snippet,contentDetails,statistics&id=${encodeURIComponent(unique.join(","))}`,
    apiKey,
  );
  return (json.items ?? []).map(channelSnapshot).filter((row): row is YoutubePublicSnapshot => Boolean(row));
}

/** One 1-unit `forHandle` call per handle (the API takes a single handle). Missing handles are dropped. */
export async function fetchChannelsByHandles(handles: string[], apiKey = youtubeDataApiKey()): Promise<YoutubePublicSnapshot[]> {
  if (!apiKey) return [];
  const unique = [...new Set(handles.map((h) => h.trim().replace(/^@/, "")).filter(Boolean))].slice(0, 12);
  const out: YoutubePublicSnapshot[] = [];
  for (const handle of unique) {
    const row = await fetchPublicYoutubeMetadata({ kind: "channel", youtubeId: null, handle }, apiKey);
    if (row) out.push(row);
  }
  return out;
}

export function channelSearchResultFromSnapshot(s: YoutubePublicSnapshot): ChannelSearchResult {
  const snippet = (s.snippetJson ?? {}) as { customUrl?: string | null };
  const stats = (s.statisticsJson ?? {}) as { subscriberCount?: number | null };
  return {
    youtubeId: s.youtubeId,
    title: s.title ?? s.youtubeId,
    handle: snippet.customUrl ?? null,
    thumbUrl: s.thumbUrl ?? null,
    subscriberCount: stats.subscriberCount ?? null,
  };
}

export function officialPublicDataClient(): LibraryPublicDataClient | null {
  if (!youtubeDataApiKey()) return null;
  const fetchPublic: YoutubePublicFetcher = (input) => fetchPublicYoutubeMetadata(input);
  return {
    fetchPublic,
    listUploads: (input) => listPublicChannelUploads(input),
    fetchChannelsByHandles: (handles) => fetchChannelsByHandles(handles),
    fetchChannelsByIds: (ids) => fetchChannelsByIds(ids),
  };
}

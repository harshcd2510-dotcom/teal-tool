import type { ReferenceItemKind } from "./types.ts";

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_IN_URL =
  /(?:youtube\.com\/(?:watch\?[^#]*[?&]v=|watch\?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i;
const CHANNEL_IN_URL = /youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/i;
const HANDLE_IN_URL = /youtube\.com\/@([A-Za-z0-9._-]+)/i;
const LEGACY_CHANNEL_IN_URL = /youtube\.com\/(c|user)\/([A-Za-z0-9._-]+)/i;

export type ParsedYoutubeIdentity =
  | {
      entity: "video";
      youtubeId: string;
      url: string;
      canonicalKey: string;
      handle: null;
    }
  | {
      entity: "channel";
      youtubeId: string | null;
      url: string;
      canonicalKey: string;
      handle: string | null;
    }
  | {
      entity: "url";
      youtubeId: null;
      url: string;
      canonicalKey: string;
      handle: null;
    };

function withHttps(raw: string): string {
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

export function normalizeHttpUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(withHttps(trimmed));
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname.includes(".")) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

export function isYoutubeHost(hostname: string): boolean {
  const host = hostname.replace(/^www\./i, "").toLowerCase();
  return host === "youtube.com" || host === "youtu.be" || host === "m.youtube.com" || host === "music.youtube.com";
}

export function parseYoutubeVideoId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (VIDEO_ID.test(trimmed) && !CHANNEL_ID.test(trimmed)) return trimmed;
  const fromUrl = trimmed.match(VIDEO_IN_URL)?.[1];
  if (fromUrl && VIDEO_ID.test(fromUrl)) return fromUrl;
  try {
    const url = new URL(withHttps(trimmed));
    const v = url.searchParams.get("v");
    if (v && VIDEO_ID.test(v)) return v;
  } catch {
    return fromUrl && VIDEO_ID.test(fromUrl) ? fromUrl : null;
  }
  return fromUrl && VIDEO_ID.test(fromUrl) ? fromUrl : null;
}

export function parseYoutubeChannelId(raw: string): string | null {
  const trimmed = raw.trim();
  if (CHANNEL_ID.test(trimmed)) return trimmed;
  return trimmed.match(CHANNEL_IN_URL)?.[1] ?? null;
}

export function canonicalWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function canonicalChannelUrl(channelId: string): string {
  return `https://www.youtube.com/channel/${channelId}`;
}

export function canonicalHandleUrl(handle: string): string {
  const clean = handle.replace(/^@/, "");
  return `https://www.youtube.com/@${clean}`;
}

export function parseYoutubeIdentity(raw: string): ParsedYoutubeIdentity | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (CHANNEL_ID.test(trimmed)) {
    return {
      entity: "channel",
      youtubeId: trimmed,
      url: canonicalChannelUrl(trimmed),
      canonicalKey: `channel:${trimmed}`,
      handle: null,
    };
  }
  const videoId = parseYoutubeVideoId(trimmed);
  if (videoId && (VIDEO_ID.test(trimmed) || /youtube|youtu\.be/i.test(trimmed))) {
    return {
      entity: "video",
      youtubeId: videoId,
      url: canonicalWatchUrl(videoId),
      canonicalKey: `video:${videoId}`,
      handle: null,
    };
  }
  const channelId = parseYoutubeChannelId(trimmed);
  if (channelId) {
    return {
      entity: "channel",
      youtubeId: channelId,
      url: canonicalChannelUrl(channelId),
      canonicalKey: `channel:${channelId}`,
      handle: null,
    };
  }
  const url = normalizeHttpUrl(trimmed);
  if (!url) return null;
  if (isYoutubeHost(url.hostname)) {
    const videoFromUrl = parseYoutubeVideoId(url.toString());
    if (videoFromUrl) {
      return {
        entity: "video",
        youtubeId: videoFromUrl,
        url: canonicalWatchUrl(videoFromUrl),
        canonicalKey: `video:${videoFromUrl}`,
        handle: null,
      };
    }
    const channelFromUrl = parseYoutubeChannelId(url.toString());
    if (channelFromUrl) {
      return {
        entity: "channel",
        youtubeId: channelFromUrl,
        url: canonicalChannelUrl(channelFromUrl),
        canonicalKey: `channel:${channelFromUrl}`,
        handle: null,
      };
    }
    const handle = url.toString().match(HANDLE_IN_URL)?.[1];
    if (handle) {
      const lower = handle.toLowerCase();
      return {
        entity: "channel",
        youtubeId: null,
        url: canonicalHandleUrl(handle),
        canonicalKey: `handle:${lower}`,
        handle,
      };
    }
    const legacy = url.toString().match(LEGACY_CHANNEL_IN_URL);
    if (legacy?.[2]) {
      const slug = legacy[2].toLowerCase();
      return {
        entity: "channel",
        youtubeId: null,
        url: `https://www.youtube.com/${legacy[1]}/${legacy[2]}`,
        canonicalKey: `legacy:${legacy[1].toLowerCase()}:${slug}`,
        handle: null,
      };
    }
  }
  url.search = "";
  const href = url.toString().replace(/\/$/, "");
  return {
    entity: "url",
    youtubeId: null,
    url: href,
    canonicalKey: `url:${href.toLowerCase()}`,
    handle: null,
  };
}

export function resolveSaveIdentity(
  kind: ReferenceItemKind,
  rawUrl: string | null | undefined,
): ParsedYoutubeIdentity | null {
  if (kind === "note") {
    const trimmed = rawUrl?.trim() ?? "";
    if (!trimmed) return null;
    return parseYoutubeIdentity(trimmed);
  }
  const trimmed = rawUrl?.trim() ?? "";
  if (!trimmed) return null;
  const parsed = parseYoutubeIdentity(trimmed);
  if (!parsed) return null;
  if (kind === "channel" && parsed.entity === "video") {
    return null;
  }
  if (kind === "video" && parsed.entity === "channel") {
    return null;
  }
  return parsed;
}

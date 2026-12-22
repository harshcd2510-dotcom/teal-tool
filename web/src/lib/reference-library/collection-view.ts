import { baselinesByChannel, formatOf, rankBreakouts, readingFor, type Reading } from "./breakout.ts";
import { canonicalWatchUrl } from "./parse-youtube.ts";
import type { PublicYoutubeMetadata, ReferenceItemRecord } from "./types.ts";

export type CollectionVideo = {
  youtubeId: string;
  title: string;
  thumbUrl: string | null;
  url: string;
  channelYoutubeId: string | null;
  channelTitle: string | null;
  channelThumbUrl: string | null;
  publishedAt: string | null;
  durationS: number | null;
  viewCount: number | null;
  format: "short" | "long" | null;
  reading: Reading | null;
  pinnedItemId: string | null;
};

export type CollectionChannel = {
  itemId: string;
  youtubeId: string | null;
  title: string;
  handle: string | null;
  thumbUrl: string | null;
  subscriberCount: number | null;
  usualLong: number | null;
  usualShort: number | null;
  breakoutCount: number;
  url: string | null;
};

export type CollectionView = {
  channels: CollectionChannel[];
  videos: CollectionVideo[];
  breakouts: CollectionVideo[];
  breakoutsThisWeek: number;
};
export type VideoSort = "breakout" | "newest" | "views";
export type VideoFilter = { format: "all" | "long" | "short"; days: 7 | 30 | 90 | null };

const DAY = 86_400_000;

export function compactCount(n: number | null): string | null {
  if (n == null) return null;
  const fmt = (value: number, unit: string) => `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10}${unit}`;
  if (n >= 1e9) return fmt(n / 1e9, "B");
  if (n >= 1e6) return fmt(n / 1e6, "M");
  if (n >= 1e3) return fmt(n / 1e3, "K");
  return String(n);
}

/** Built from the user's own rows plus fresh public cache only. Serializable for client components. */
export function buildCollectionView(input: {
  items: ReferenceItemRecord[];
  publicByYoutubeId: Record<string, PublicYoutubeMetadata>;
  discovered: PublicYoutubeMetadata[];
  now: Date;
}): CollectionView {
  const { now } = input;
  const pins = new Map(
    input.items.filter((item) => item.kind === "video" && item.youtubeId).map((item) => [item.youtubeId as string, item.id]),
  );
  const channelItems = input.items.filter((item) => item.kind === "channel");
  const avatars = new Map<string, string | null>();
  for (const item of channelItems) {
    if (item.youtubeId) avatars.set(item.youtubeId, input.publicByYoutubeId[item.youtubeId]?.thumbUrl ?? null);
  }

  const pool = new Map<string, PublicYoutubeMetadata>();
  for (const row of input.discovered) if (row.kind === "video" && row.fresh) pool.set(row.youtubeId, row);
  for (const youtubeId of pins.keys()) {
    const row = input.publicByYoutubeId[youtubeId];
    if (row?.fresh && row.kind === "video") pool.set(youtubeId, row);
  }
  const all = [...pool.values()];
  const baselines = baselinesByChannel(all, now);

  const videos: CollectionVideo[] = all.map((row) => ({
    youtubeId: row.youtubeId,
    title: row.title ?? row.youtubeId,
    thumbUrl: row.thumbUrl,
    url: canonicalWatchUrl(row.youtubeId),
    channelYoutubeId: row.channelYoutubeId,
    channelTitle: row.channelTitle,
    channelThumbUrl: row.channelYoutubeId ? avatars.get(row.channelYoutubeId) ?? null : null,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    durationS: row.durationS,
    viewCount: row.viewCount,
    format: formatOf(row.durationS),
    reading: readingFor(row, row.channelYoutubeId ? baselines.get(row.channelYoutubeId) : undefined, now),
    pinnedItemId: pins.get(row.youtubeId) ?? null,
  }));

  const breakouts = rankBreakouts(
    videos.map((video) => ({ video, publishedAt: video.publishedAt ? new Date(video.publishedAt) : null, reading: video.reading })),
  ).map((row) => row.video);

  const channels: CollectionChannel[] = channelItems.map((item) => {
    const meta = item.youtubeId ? input.publicByYoutubeId[item.youtubeId] : undefined;
    return {
      itemId: item.id,
      youtubeId: item.youtubeId,
      title: item.title || meta?.title || item.url || "Channel",
      handle: meta?.handle ?? null,
      thumbUrl: meta?.thumbUrl ?? null,
      subscriberCount: meta?.subscriberCount ?? null,
      usualLong: item.youtubeId ? baselines.get(item.youtubeId)?.long ?? null : null,
      usualShort: item.youtubeId ? baselines.get(item.youtubeId)?.short ?? null : null,
      breakoutCount: breakouts.filter((video) => video.channelYoutubeId && video.channelYoutubeId === item.youtubeId).length,
      url: item.url,
    };
  });

  const weekAgo = now.getTime() - 7 * DAY;
  const breakoutsThisWeek = breakouts.filter(
    (video) => video.publishedAt && new Date(video.publishedAt).getTime() >= weekAgo,
  ).length;
  return { channels, videos, breakouts, breakoutsThisWeek };
}

export function sortAndFilterVideos(
  videos: CollectionVideo[],
  sort: VideoSort,
  filter: VideoFilter,
  now: Date,
): CollectionVideo[] {
  const cutoff = filter.days ? now.getTime() - filter.days * DAY : null;
  const kept = videos.filter((video) => {
    if (filter.format !== "all" && video.format !== filter.format) return false;
    if (cutoff != null && (!video.publishedAt || new Date(video.publishedAt).getTime() < cutoff)) return false;
    return true;
  });
  const time = (video: CollectionVideo) => (video.publishedAt ? new Date(video.publishedAt).getTime() : 0);
  const score = (video: CollectionVideo) => video.reading?.value ?? 0;
  return [...kept].sort((a, b) => {
    if (sort === "views") return (b.viewCount ?? 0) - (a.viewCount ?? 0) || time(b) - time(a);
    if (sort === "breakout") return score(b) - score(a) || time(b) - time(a);
    return time(b) - time(a);
  });
}

/** What the angles engine needs about one breakout, including its reading. */
export function angleSourceFor(
  view: CollectionView,
  youtubeId: string,
  description: string | null,
): { title: string; description: string | null; channelTitle: string | null; readingLabel: string | null; durationS: number | null } | null {
  const video = view.videos.find((row) => row.youtubeId === youtubeId);
  if (!video) return null;
  return {
    title: video.title,
    description,
    channelTitle: video.channelTitle,
    readingLabel: video.reading?.label ?? null,
    durationS: video.durationS,
  };
}

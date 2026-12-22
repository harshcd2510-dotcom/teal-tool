import { and, asc, eq, isNotNull } from "drizzle-orm";
import * as schema from "../db/schema.ts";
import type { IntelligenceClaim } from "../intelligence/types.ts";
import { assertReferenceClaims } from "./boundary.ts";
import { channelBaselines, formatOf, median, rankBreakouts, readingFor } from "./breakout.ts";
import { getFreshPublicCache, listDiscoveredVideosForChannels, type LibraryDb } from "./store.ts";
import { MY_CHANNELS_ROLE, type PublicYoutubeMetadata } from "./types.ts";
import { youtubeConnectOffered } from "../youtube/connect-offer.ts";

/**
 * Public channel profile (channel context spec §5): what a channel's public uploads say about it,
 * read from the shared YouTube cache. Computed at read time, so it expires with the cache and
 * holds public data only. Never CTR, retention or anything that needs Connect YouTube.
 */

const DAY = 86_400_000;
export const PROFILE_RHYTHM_DAYS = 90;
export const PROFILE_TOP_TITLES = 10;
export const PROFILE_BREAKOUTS = 5;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export type PublicProfileVideo = Pick<
  PublicYoutubeMetadata,
  "youtubeId" | "title" | "publishedAt" | "durationS" | "viewCount" | "channelYoutubeId"
>;

export type PublicChannelProfile = {
  youtubeId: string;
  title: string | null;
  handle: string | null;
  subscriberCount: number | null;
  /** Uploads in the cached window. */
  videoCount: number;
  rhythm: { uploadsPerWeek: number; usualWeekday: string | null; lastUploadAt: Date | null };
  formats: { shorts: number; long: number; typicalLongS: number | null };
  medianViews: { short: number | null; long: number | null };
  topTitles: Array<{ title: string; viewCount: number; format: "short" | "long" | null }>;
  breakouts: Array<{ title: string; label: string; format: "short" | "long" | null }>;
  titlePatterns: string[];
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function share(count: number, total: number): string {
  return `${Math.round((count / total) * 100)}%`;
}

/** Plain-language title habits, from the titles alone. Only patterns that cover at least a quarter of titles. */
export function titlePatterns(titles: string[]): string[] {
  const list = titles.map((title) => title.trim()).filter(Boolean);
  if (list.length < 4) return [];
  const checks: Array<[string, RegExp]> = [
    ["a number", /\d/],
    ["a question", /\?/],
    ["\"how to\" or \"how I\"", /\bhow (to|i)\b/i],
    ["brackets or parentheses", /[[(]/],
    ["a word in ALL CAPS", /\b[A-Z]{3,}\b/],
    ["first person (I / my)", /\b(i|my|i'm|i’m)\b/i],
  ];
  const out: string[] = [];
  for (const [label, re] of checks) {
    const hits = list.filter((title) => re.test(title)).length;
    if (hits / list.length >= 0.25) out.push(`${share(hits, list.length)} of titles use ${label}`);
  }
  const words = median(list.map((title) => title.split(/\s+/).length));
  if (words != null) out.push(`typical title is about ${Math.round(words)} words`);
  return out;
}

export function buildPublicChannelProfile(input: {
  channel: Pick<PublicYoutubeMetadata, "youtubeId" | "title" | "handle" | "subscriberCount">;
  videos: PublicProfileVideo[];
  now?: Date;
}): PublicChannelProfile | null {
  const now = input.now ?? new Date();
  const videos = input.videos.filter((video) => video.title);
  if (videos.length === 0) return null;

  const dated = videos
    .filter((video): video is PublicProfileVideo & { publishedAt: Date } => video.publishedAt != null)
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  const recent = dated.filter((video) => now.getTime() - video.publishedAt.getTime() <= PROFILE_RHYTHM_DAYS * DAY);
  const weekdayCounts = new Map<number, number>();
  for (const video of recent) weekdayCounts.set(video.publishedAt.getUTCDay(), (weekdayCounts.get(video.publishedAt.getUTCDay()) ?? 0) + 1);
  const [topDay] = [...weekdayCounts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  // A "usual" day needs a pattern: at least 3 recent uploads and the top day holding a third of them.
  const usualWeekday = topDay && recent.length >= 3 && topDay[1] / recent.length >= 1 / 3 ? WEEKDAYS[topDay[0]]! : null;

  const shorts = videos.filter((video) => formatOf(video.durationS) === "short");
  const long = videos.filter((video) => formatOf(video.durationS) === "long");
  const views = (rows: PublicProfileVideo[]) => median(rows.map((row) => row.viewCount).filter((v): v is number => v != null));
  const typicalLong = median(long.map((video) => video.durationS).filter((v): v is number => v != null));

  const topTitles = videos
    .filter((video): video is PublicProfileVideo & { viewCount: number } => video.viewCount != null)
    .sort((a, b) => b.viewCount - a.viewCount)
    .slice(0, PROFILE_TOP_TITLES)
    .map((video) => ({ title: video.title!, viewCount: video.viewCount, format: formatOf(video.durationS) }));

  const baselines = channelBaselines(videos, now);
  const breakouts = rankBreakouts(
    videos.map((video) => ({ ...video, reading: readingFor(video, baselines, now) })),
  )
    .slice(0, PROFILE_BREAKOUTS)
    .map((video) => ({ title: video.title!, label: video.reading.label, format: formatOf(video.durationS) }));

  return {
    youtubeId: input.channel.youtubeId,
    title: input.channel.title ?? null,
    handle: input.channel.handle ?? null,
    subscriberCount: input.channel.subscriberCount ?? null,
    videoCount: videos.length,
    rhythm: {
      uploadsPerWeek: round1(recent.length / (PROFILE_RHYTHM_DAYS / 7)),
      usualWeekday,
      lastUploadAt: dated[0]?.publishedAt ?? null,
    },
    formats: { shorts: shorts.length, long: long.length, typicalLongS: typicalLong == null ? null : Math.round(typicalLong) },
    medianViews: { short: views(shorts), long: views(long) },
    topTitles,
    breakouts,
    titlePatterns: titlePatterns(videos.map((video) => video.title!)),
  };
}

function count(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function minutes(seconds: number): string {
  return seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)} min`;
}

/** One-line summaries, shared by the engine claims and the model brief. */
function profileLines(profile: PublicChannelProfile): string[] {
  const name = profile.title ?? profile.handle ?? "this channel";
  const lines: string[] = [];
  const subs = profile.subscriberCount != null ? `, ${count(profile.subscriberCount)} subscribers` : "";
  lines.push(`${name}${subs}. Read from its newest ${profile.videoCount} public uploads.`);
  const day = profile.rhythm.usualWeekday ? `, usually on ${profile.rhythm.usualWeekday}` : "";
  lines.push(`Uploads about ${profile.rhythm.uploadsPerWeek} a week over the last ${PROFILE_RHYTHM_DAYS} days${day}.`);
  const length = profile.formats.typicalLongS != null ? `; typical long-form runs ${minutes(profile.formats.typicalLongS)}` : "";
  lines.push(`Format mix: ${profile.formats.long} long-form, ${profile.formats.shorts} Shorts${length}.`);
  const medians = [
    profile.medianViews.long != null ? `long-form ${count(profile.medianViews.long)}` : null,
    profile.medianViews.short != null ? `Shorts ${count(profile.medianViews.short)}` : null,
  ].filter(Boolean);
  if (medians.length > 0) lines.push(`Median views: ${medians.join(", ")}.`);
  if (profile.titlePatterns.length > 0) lines.push(`Title habits: ${profile.titlePatterns.join("; ")}.`);
  return lines;
}

/**
 * Engine claims for Produce. Scope "reference": public data, never owned Channel Brain evidence,
 * so it can't pass for analytics. Titles go in as quoted examples.
 */
export function publicProfileClaims(profile: PublicChannelProfile): IntelligenceClaim[] {
  const base = {
    kind: "observation" as const,
    scope: "reference" as const,
    provenance: { sourceType: "teal_reference" as const, sourceId: profile.youtubeId },
    freshness: "historical_research" as const,
    evidence: [`yt=${profile.youtubeId}`, "source=public_profile"],
  };
  const lines = profileLines(profile);
  const claims: IntelligenceClaim[] = [
    {
      ...base,
      id: `public-profile:${profile.youtubeId}:summary`,
      topic: "content",
      text: `The creator's own channel (public data only, not connected analytics): ${lines.join(" ")}`,
    },
  ];
  if (profile.topTitles.length > 0) {
    claims.push({
      ...base,
      id: `public-profile:${profile.youtubeId}:top-titles`,
      topic: "packaging",
      text: `The creator's most viewed public uploads: ${profile.topTitles
        .slice(0, 5)
        .map((row) => `“${row.title}” (${count(row.viewCount)} views)`)
        .join("; ")}.`,
    });
  }
  if (profile.breakouts.length > 0) {
    claims.push({
      ...base,
      id: `public-profile:${profile.youtubeId}:breakouts`,
      topic: "packaging",
      text: `The creator's breakouts against their own usual views: ${profile.breakouts
        .map((row) => `“${row.title}” (${row.label})`)
        .join("; ")}.`,
    });
  }
  assertReferenceClaims(claims);
  return claims;
}

/** Model-only brief for Channel Doctor when YouTube isn't connected. */
export function publicProfileBrief(profile: PublicChannelProfile): string {
  return [
    "CHANNEL (public YouTube data only: titles, views, upload dates; you may quote these numbers)",
    ...profileLines(profile).map((line) => `- ${line}`),
    profile.topTitles.length > 0 ? "Most viewed:" : null,
    ...profile.topTitles.map((row) => `- "${row.title}" · ${row.format === "short" ? "Short" : "Long"} · ${count(row.viewCount)} views`),
    profile.breakouts.length > 0 ? "Breakouts (against this channel's usual views):" : null,
    ...profile.breakouts.map((row) => `- "${row.title}" · ${row.label}`),
    "",
    youtubeConnectOffered()
      ? "YouTube is not connected, so CTR, impressions, retention and watch time are unknown. Never estimate them; say Connect YouTube unlocks them."
      : "CTR, impressions, retention and watch time are private analytics Teal can't read yet. Never estimate them, and never tell the creator to connect YouTube.",
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

export async function loadPublicChannelProfile(
  db: LibraryDb,
  channelYoutubeId: string,
  now: Date = new Date(),
): Promise<PublicChannelProfile | null> {
  const channel = await getFreshPublicCache(db, channelYoutubeId, now);
  if (!channel || channel.kind !== "channel") return null;
  const videos = await listDiscoveredVideosForChannels(db, [channelYoutubeId], now);
  return buildPublicChannelProfile({ channel, videos, now });
}

/** The first channel the creator put in My channels (oldest membership), or null. */
export async function firstMyChannelYoutubeId(db: LibraryDb, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ youtubeId: schema.referenceItems.youtubeId })
    .from(schema.referenceItems)
    .innerJoin(schema.referenceItemCollections, eq(schema.referenceItemCollections.itemId, schema.referenceItems.id))
    .innerJoin(schema.referenceCollections, eq(schema.referenceCollections.id, schema.referenceItemCollections.collectionId))
    .where(
      and(
        eq(schema.referenceItems.userId, userId),
        eq(schema.referenceItems.kind, "channel"),
        isNotNull(schema.referenceItems.youtubeId),
        eq(schema.referenceCollections.userId, userId),
        eq(schema.referenceCollections.role, MY_CHANNELS_ROLE),
      ),
    )
    .orderBy(asc(schema.referenceItemCollections.addedAt))
    .limit(1);
  return row?.youtubeId ?? null;
}

/** Public profile of the creator's first My channels entry: the fallback when YouTube isn't connected. */
export async function loadMyChannelPublicProfile(db: LibraryDb, userId: string): Promise<PublicChannelProfile | null> {
  const youtubeId = await firstMyChannelYoutubeId(db, userId);
  return youtubeId ? loadPublicChannelProfile(db, youtubeId) : null;
}

/** Title of the first My channels entry when its public data is cached; a cheap check for Home. */
export async function myChannelPublicTitle(db: LibraryDb, userId: string): Promise<string | null> {
  const youtubeId = await firstMyChannelYoutubeId(db, userId);
  if (!youtubeId) return null;
  const channel = await getFreshPublicCache(db, youtubeId);
  return channel?.kind === "channel" ? (channel.title ?? channel.handle ?? null) : null;
}

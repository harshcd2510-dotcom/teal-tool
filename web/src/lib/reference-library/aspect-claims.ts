import type { IntelligenceClaim } from "../intelligence/types.ts";
import { assertReferenceClaims } from "./boundary.ts";
import { baselinesByChannel, median, rankBreakouts, readingFor } from "./breakout.ts";
import type { LibraryAspect, PublicYoutubeMetadata, ReferenceItemRecord } from "./types.ts";

const DAY = 86_400_000;
const MAX_THUMBS = 4;
const MAX_TITLES = 8;

/** A channel's strongest videos: top readings, else its most-viewed of the last 90 days. */
function topVideosForChannel(channelId: string, discovered: PublicYoutubeMetadata[], now: Date): PublicYoutubeMetadata[] {
  const own = discovered.filter((row) => row.kind === "video" && row.fresh && row.channelYoutubeId === channelId);
  const baselines = baselinesByChannel(own, now).get(channelId);
  const ranked = rankBreakouts(own.map((row) => ({ ...row, reading: readingFor(row, baselines, now) })));
  if (ranked.length > 0) return ranked;
  const cutoff = now.getTime() - 90 * DAY;
  return own
    .filter((row) => (row.publishedAt?.getTime() ?? 0) >= cutoff)
    .sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0));
}

const RECENT_UPLOADS = 20;

function recentUploads(channelId: string, discovered: PublicYoutubeMetadata[]): PublicYoutubeMetadata[] {
  return discovered
    .filter((row) => row.kind === "video" && row.fresh && row.channelYoutubeId === channelId)
    .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))
    .slice(0, RECENT_UPLOADS);
}

function claim(itemId: string, aspect: LibraryAspect, text: string): IntelligenceClaim {
  return {
    id: `reference-aspect:${aspect}:${itemId}`,
    kind: "observation",
    scope: "reference",
    topic: aspect === "format" ? "structure" : "packaging",
    text,
    provenance: { sourceType: "teal_reference", sourceId: itemId },
    freshness: "historical_research",
    evidence: [`aspect=${aspect}`, `item=${itemId}`],
  };
}

function thumbLine(row: PublicYoutubeMetadata, notes: Record<string, string>): string {
  const look = row.styleNote ?? notes[row.youtubeId];
  return `“${row.title}”${look ? ` — looks like: ${look}` : ""} ${row.thumbUrl}`;
}

type AspectInput = {
  items: ReferenceItemRecord[];
  aspects: Record<string, LibraryAspect[]>;
  publicByYoutubeId: Record<string, PublicYoutubeMetadata>;
  discovered: PublicYoutubeMetadata[];
  now: Date;
  /** Vision style notes by youtubeId (see thumb-style.ts). */
  styleNotes?: Record<string, string>;
};

function videosFor(item: ReferenceItemRecord, input: AspectInput): PublicYoutubeMetadata[] {
  if (!item.youtubeId) return [];
  return item.kind === "channel"
    ? topVideosForChannel(item.youtubeId, input.discovered, input.now)
    : [input.publicByYoutubeId[item.youtubeId]].filter((row): row is PublicYoutubeMetadata => Boolean(row?.fresh));
}

/** The exact thumbnails a "like its Thumbnails" reference will show the engine. */
export function thumbnailReferenceRows(input: AspectInput): PublicYoutubeMetadata[] {
  return input.items
    .filter((item) => (input.aspects[item.id] ?? []).includes("thumbnail"))
    .flatMap((item) => videosFor(item, input).slice(0, MAX_THUMBS).filter((row) => row.thumbUrl));
}

/** "Like its Thumbnails / Titles / Format" → reference-scoped claims the engines read. */
export function aspectClaims(input: AspectInput): IntelligenceClaim[] {
  const claims: IntelligenceClaim[] = [];
  for (const item of input.items) {
    const wanted = input.aspects[item.id] ?? [];
    if (wanted.length === 0 || !item.youtubeId) continue;
    const videos = videosFor(item, input);
    if (videos.length === 0) continue;
    const who = videos[0]?.channelTitle ?? item.title ?? "this channel";
    if (wanted.includes("thumbnail")) {
      const thumbs = videos.slice(0, MAX_THUMBS).filter((row) => row.thumbUrl).map((row) => thumbLine(row, input.styleNotes ?? {}));
      if (thumbs.length) {
        claims.push(claim(item.id, "thumbnail", `Thumbnail style reference (${who}) — match the composition, colour and text treatment, in this creator's own look: ${thumbs.join("; ")}`));
      }
    }
    if (wanted.includes("title")) {
      const titles = videos.slice(0, MAX_TITLES).map((row) => `“${row.title}”`);
      claims.push(claim(item.id, "title", `Title pattern reference (${who}) — learn the structure, never reuse the wording: ${titles.join(", ")}`));
    }
    if (wanted.includes("format")) {
      // Format describes how the channel publishes now: its recent uploads, not its biggest hits.
      const sample = item.kind === "channel" ? recentUploads(item.youtubeId, input.discovered) : videos;
      const mid = median(sample.map((row) => row.durationS).filter((d): d is number => d != null && d > 0));
      const kind = mid != null && mid <= 180 ? "Shorts" : "long-form";
      const times = sample.map((row) => row.publishedAt?.getTime()).filter((t): t is number => t != null).sort((a, b) => b - a);
      const cadence = median(times.slice(1).map((t, i) => (times[i]! - t) / DAY));
      claims.push(claim(item.id, "format", `Format reference (${who}) — ${kind}${mid ? `, about ${Math.max(1, Math.round(mid / 60))} min` : ""}${cadence ? `, a new upload every ~${Math.max(1, Math.round(cadence))} days` : ""}.`));
    }
  }
  assertReferenceClaims(claims);
  return claims;
}

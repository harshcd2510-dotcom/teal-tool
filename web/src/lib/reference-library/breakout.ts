/**
 * Breakout readings for Library videos. Pure, computed at read time, never stored.
 * Creator-facing words: "N× usual" and "Rising" (never "outlier").
 */
export type VideoFormat = "short" | "long";
/** `value` is always views ÷ usual (rounded), so every breakout ranks on one scale. */
export type Reading = { kind: "multiple"; value: number; label: string } | { kind: "rising"; label: "Rising"; value: number };
export type BreakoutInput = {
  youtubeId: string;
  channelYoutubeId: string | null;
  viewCount: number | null;
  durationS: number | null;
  publishedAt: Date | null;
};
export type ChannelBaselines = { short: number | null; long: number | null };

export const SHORT_MAX_S = 180;
export const MIN_BASELINE_SAMPLE = 8;
export const BASELINE_MIN_AGE_DAYS = 7;
export const MULTIPLE_MIN_AGE_DAYS = 3;
export const RISING_MAX_AGE_DAYS = 7;
export const MULTIPLE_THRESHOLD = 3;
/** Early lift worth calling out: 2× usual inside the first week (1× flooded busy channels on live data). */
export const RISING_THRESHOLD = 2;
const DAY = 86_400_000;

function ageDays(video: { publishedAt: Date | null }, now: Date): number | null {
  return video.publishedAt ? (now.getTime() - video.publishedAt.getTime()) / DAY : null;
}

export function formatOf(durationS: number | null): VideoFormat | null {
  if (durationS == null || durationS <= 0) return null;
  return durationS <= SHORT_MAX_S ? "short" : "long";
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Median views of ≥ 8 same-format videos aged ≥ 7 days. */
export function usualViews(videos: BreakoutInput[], format: VideoFormat, now: Date): number | null {
  const views = videos
    .filter((video) => formatOf(video.durationS) === format && video.viewCount != null)
    .filter((video) => (ageDays(video, now) ?? -1) >= BASELINE_MIN_AGE_DAYS)
    .map((video) => video.viewCount as number);
  if (views.length < MIN_BASELINE_SAMPLE) return null;
  const usual = median(views);
  return usual && usual > 0 ? usual : null;
}

export function channelBaselines(videos: BreakoutInput[], now: Date): ChannelBaselines {
  return { short: usualViews(videos, "short", now), long: usualViews(videos, "long", now) };
}

export function baselinesByChannel(videos: BreakoutInput[], now: Date): Map<string, ChannelBaselines> {
  const groups = new Map<string, BreakoutInput[]>();
  for (const video of videos) {
    if (!video.channelYoutubeId) continue;
    const list = groups.get(video.channelYoutubeId) ?? [];
    list.push(video);
    groups.set(video.channelYoutubeId, list);
  }
  const out = new Map<string, ChannelBaselines>();
  for (const [id, list] of groups) out.set(id, channelBaselines(list, now));
  return out;
}

function roundMultiple(value: number): number {
  return value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
}

export function multipleLabel(value: number): string {
  return `${roundMultiple(value)}× usual`;
}

export function readingFor(video: BreakoutInput, baselines: ChannelBaselines | undefined, now: Date): Reading | null {
  const format = formatOf(video.durationS);
  const age = ageDays(video, now);
  if (!format || !baselines || video.viewCount == null || age == null || age < 0) return null;
  const usual = baselines[format];
  if (!usual) return null;
  const ratio = video.viewCount / usual;
  if (age <= RISING_MAX_AGE_DAYS && ratio >= RISING_THRESHOLD) return { kind: "rising", label: "Rising", value: roundMultiple(ratio) };
  if (age < MULTIPLE_MIN_AGE_DAYS) return null;
  if (ratio < MULTIPLE_THRESHOLD) return null;
  return { kind: "multiple", value: roundMultiple(ratio), label: multipleLabel(ratio) };
}

/** Strongest first (views ÷ usual); newest wins ties. */
export function rankBreakouts<T extends { publishedAt: Date | null; reading: Reading | null }>(
  rows: T[],
): Array<T & { reading: Reading }> {
  const withReading = rows.filter((row): row is T & { reading: Reading } => row.reading != null);
  return withReading.sort(
    (a, b) => b.reading.value - a.reading.value || (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
  );
}

import type { CatalogIntelligenceRow } from "../intelligence/types.ts";

/**
 * A compact, model-only read of the creator's own catalog so Channel Doctor can
 * talk about *this* channel: what the videos are about, which formats and
 * lengths they use, how often they upload, and what has pulled views.
 *
 * Every number here comes from the owned YouTube catalog. Nothing is
 * estimated. Hold % values are listed so grounding can allow them.
 */

const RECENT = 12;
const TOP = 5;

export type ChannelBriefInput = {
  channelTitle?: string | null;
  catalog: CatalogIntelligenceRow[];
  now?: Date;
};

function isPublishedVideo(row: CatalogIntelligenceRow): boolean {
  if (row.catalogKind === "scheduled") return false;
  return !row.privacyStatus || row.privacyStatus === "public";
}

function kindLabel(kind: string): string {
  if (kind === "short") return "Short";
  if (kind === "livestream" || kind === "replay") return "Stream";
  return "Long";
}

function minutes(seconds: number | null): string {
  if (seconds == null) return "?";
  if (seconds < 60) return `${seconds}s`;
  return `${Math.round(seconds / 60)}m`;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function holdPct(row: CatalogIntelligenceRow): number | null {
  return row.avgViewPercentage == null ? null : Math.round(row.avgViewPercentage);
}

function ago(date: Date | null, now: Date): string {
  if (!date) return "?";
  const days = Math.max(0, Math.round((now.getTime() - date.getTime()) / 86_400_000));
  if (days < 1) return "today";
  if (days < 60) return `${days}d ago`;
  return `${Math.round(days / 30)}mo ago`;
}

function line(row: CatalogIntelligenceRow, now: Date): string {
  const hold = holdPct(row);
  return [
    `"${row.title.slice(0, 110)}"`,
    kindLabel(row.catalogKind),
    minutes(row.durationS),
    row.viewCount != null ? `${row.viewCount.toLocaleString("en-US")} views` : null,
    hold != null ? `${hold}% avg viewed` : null,
    ago(row.publishedAt, now),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Model-facing brief, or null when there is no catalog to read. */
export function channelBrief(input: ChannelBriefInput): string | null {
  const now = input.now ?? new Date();
  const rows = input.catalog.filter(isPublishedVideo);
  if (rows.length === 0) return null;

  const byDate = [...rows].sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
  const counts = { Long: 0, Short: 0, Stream: 0 } as Record<string, number>;
  for (const row of rows) counts[kindLabel(row.catalogKind)] += 1;
  const views = rows.map((row) => row.viewCount).filter((v): v is number => v != null);
  const totalViews = views.reduce((sum, v) => sum + v, 0);
  const longDurations = rows
    .filter((row) => kindLabel(row.catalogKind) !== "Short")
    .map((row) => row.durationS)
    .filter((v): v is number => v != null);
  const gaps: number[] = [];
  const dated = byDate.filter((row) => row.publishedAt).slice(0, 11);
  for (let i = 1; i < dated.length; i += 1) {
    gaps.push(Math.round((dated[i - 1]!.publishedAt!.getTime() - dated[i]!.publishedAt!.getTime()) / 86_400_000));
  }
  const top = [...rows].filter((row) => row.viewCount != null).sort((a, b) => b.viewCount! - a.viewCount!).slice(0, TOP);

  const medianLong = median(longDurations);
  const medianViews = median(views);
  const medianGap = median(gaps);
  const lines = [
    `CHANNEL (owned YouTube catalog, real numbers; you may quote them)`,
    input.channelTitle ? `Name: ${input.channelTitle}` : null,
    `Public uploads: ${rows.length} (long-form ${counts.Long}, Shorts ${counts.Short}, streams/replays ${counts.Stream})`,
    views.length > 0 ? `Views across these uploads: ${totalViews.toLocaleString("en-US")}; typical video: ${medianViews?.toLocaleString("en-US")} views` : null,
    medianLong != null ? `Typical long-form length: ${minutes(medianLong)}` : null,
    medianGap != null ? `Upload rhythm: about every ${medianGap} day${medianGap === 1 ? "" : "s"} lately; last upload ${ago(byDate[0]?.publishedAt ?? null, now)}` : null,
    "",
    `Most recent uploads (newest first):`,
    ...byDate.slice(0, RECENT).map((row) => `- ${line(row, now)}`),
    top.length > 0 ? "" : null,
    top.length > 0 ? `Most viewed:` : null,
    ...top.map((row) => `- ${line(row, now)}`),
    "",
    "Read the titles for topics, language and format mix. Subscriber count and CTR are only known if they appear in the claims.",
  ];
  return lines.filter((row): row is string => row !== null).join("\n");
}

/** Hold % figures the brief exposes, so grounding lets the model repeat them. */
export function briefPercentFigures(catalog: CatalogIntelligenceRow[]): Set<string> {
  const out = new Set<string>();
  for (const row of catalog.filter(isPublishedVideo)) {
    const hold = holdPct(row);
    if (hold != null) out.add(String(hold));
  }
  return out;
}

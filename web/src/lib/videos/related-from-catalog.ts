import type { RelatedVideoCard } from "./production-package.ts";

export type CatalogRelatedSeed = {
  youtubeVideoId: string;
  title: string;
  thumbUrl?: string | null;
  publishedAt?: Date | null;
  viewCount?: number | null;
  avgViewPercentage?: number | null;
};

const STOP = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "to",
  "of",
  "in",
  "on",
  "for",
  "with",
  "my",
  "your",
  "our",
  "is",
  "are",
  "be",
  "how",
  "why",
  "what",
  "that",
  "this",
  "from",
  "into",
  "about",
]);

export function tokenizeTopic(topic: string): string[] {
  return topic
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !STOP.has(word));
}

function formatViews(viewCount: number | null | undefined) {
  if (viewCount == null || !Number.isFinite(viewCount)) return undefined;
  if (viewCount >= 1_000_000) return `${(viewCount / 1_000_000).toFixed(1)}M views`;
  if (viewCount >= 1_000) return `${(viewCount / 1_000).toFixed(1)}k views`;
  return `${Math.round(viewCount)} views`;
}

function overlapScore(tokens: string[], title: string) {
  if (tokens.length === 0) return 0;
  const hay = title.toLowerCase();
  let hits = 0;
  for (const token of tokens) {
    if (hay.includes(token)) hits += 1;
  }
  return hits;
}

/**
 * Pick 3–7 related catalog cards by title keyword overlap.
 * Empty is valid when overlap is weak — do not force unrelated catalog filler.
 * Opportunity line only when hold + views both exist and hold is strong vs weak views.
 */
export function selectRelatedCatalogVideos(
  topic: string,
  catalog: CatalogRelatedSeed[],
  options?: { minScore?: number; limit?: number },
): RelatedVideoCard[] {
  const tokens = tokenizeTopic(topic);
  if (tokens.length === 0 || catalog.length === 0) return [];

  const minScore = options?.minScore ?? 1;
  const limit = Math.min(7, Math.max(3, options?.limit ?? 5));
  const views = catalog
    .map((row) => row.viewCount)
    .filter((value): value is number => value != null && Number.isFinite(value));
  const viewMedian =
    views.length === 0
      ? null
      : [...views].sort((a, b) => a - b)[Math.floor(views.length / 2)] ?? null;

  const scored = catalog
    .map((row) => ({
      row,
      score: overlapScore(tokens, row.title),
    }))
    .filter((item) => item.score >= minScore)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (b.row.viewCount ?? 0) - (a.row.viewCount ?? 0);
    })
    .slice(0, limit);

  return scored.map(({ row }) => {
    const viewsLabel = formatViews(row.viewCount ?? null);
    const hold = row.avgViewPercentage;
    let opportunity = "";
    if (
      hold != null &&
      Number.isFinite(hold) &&
      hold >= 40 &&
      row.viewCount != null &&
      viewMedian != null &&
      viewMedian > 0 &&
      row.viewCount < viewMedian * 0.7
    ) {
      opportunity = `Hold ${Math.round(hold)}% with below-median views — packaging may still leave reach on the table.`;
    }

    return {
      title: row.title,
      viewsLabel,
      covers: "From your channel catalog.",
      opportunity,
      url: `https://www.youtube.com/watch?v=${row.youtubeVideoId}`,
      thumbUrl: row.thumbUrl ?? undefined,
    };
  });
}

import type { CatalogIntelligenceRow, IntelligenceBundle, IntelligenceRecommendation } from "./types.ts";

export const MIN_RESCUE_COMPARABLE = 3;

/**
 * Rescue never judges a video younger than this: a new upload always looks
 * "below peers" on views. One value for every format today; it will later vary by format.
 */
export const MIN_RESCUE_AGE_DAYS = 7;

const DAY_MS = 86_400_000;

export type RescueOptions = {
  now?: Date;
  /** The channel's learning setting. Off (default): private/unlisted uploads are never peers, like the Brain. */
  learnFromNonPublic?: boolean;
};

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function isPublic(privacyStatus: string | null) {
  return privacyStatus === "public";
}

function formatBand(kind: string) {
  if (kind === "short") return "Shorts";
  if (kind === "livestream" || kind === "replay") return kind;
  return "long-form";
}

function comparable(
  rows: CatalogIntelligenceRow[],
  target: CatalogIntelligenceRow,
  learnFromNonPublic: boolean,
): CatalogIntelligenceRow[] {
  return rows.filter((row) => {
    if (row.youtubeVideoId === target.youtubeVideoId) return false;
    if (!learnFromNonPublic && !isPublic(row.privacyStatus)) return false;
    if (row.catalogKind !== target.catalogKind) return false;
    if (
      target.durationS != null &&
      row.durationS != null &&
      (row.durationS < target.durationS * 0.5 || row.durationS > target.durationS * 2)
    ) {
      return false;
    }
    return row.avgViewPercentage != null && row.viewCount != null;
  });
}

export function rescueEligible(
  row: CatalogIntelligenceRow,
  catalog: CatalogIntelligenceRow[],
  options: RescueOptions = {},
): {
  ok: boolean;
  evidence: string[];
  reason?: string;
} {
  if (!isPublic(row.privacyStatus)) {
    return { ok: false, evidence: [], reason: "not public" };
  }
  const now = options.now ?? new Date();
  if (!row.publishedAt || now.getTime() - row.publishedAt.getTime() < MIN_RESCUE_AGE_DAYS * DAY_MS) {
    return { ok: false, evidence: [], reason: "too new to judge" };
  }
  if (row.avgViewPercentage == null || row.viewCount == null) {
    return { ok: false, evidence: [], reason: "missing hold or views" };
  }
  const peers = comparable(catalog, row, options.learnFromNonPublic === true);
  if (peers.length < MIN_RESCUE_COMPARABLE) {
    return {
      ok: false,
      evidence: [`comparable=${peers.length}`, `format=${formatBand(row.catalogKind)}`],
      reason: "comparable set too small",
    };
  }
  const holdMedian = median(peers.map((item) => item.avgViewPercentage!));
  const viewMedian = median(peers.map((item) => item.viewCount!));
  if (holdMedian == null || viewMedian == null) {
    return { ok: false, evidence: [], reason: "no peer medians" };
  }
  const holdOk = row.avgViewPercentage >= holdMedian;
  const viewsOk = row.viewCount < viewMedian;
  const evidence = [
    `format=${formatBand(row.catalogKind)}`,
    `hold=${Math.round(row.avgViewPercentage)}% vs peer median ${Math.round(holdMedian)}%`,
    `views=${row.viewCount} vs peer median ${Math.round(viewMedian)}`,
    `comparable n=${peers.length}`,
  ];
  if (!holdOk || !viewsOk) {
    return { ok: false, evidence, reason: !holdOk ? "hold not above peers" : "views not below peers" };
  }
  return { ok: true, evidence };
}

export function craftRecommendations(bundle: IntelligenceBundle, limit = 3): IntelligenceRecommendation[] {
  const usable = bundle.claims.filter(
    (claim) => claim.scope === "global" && claim.kind === "fact" && claim.freshness === "current_help",
  );
  const preferredIds = [
    "craft:packaging",
    "craft:hook-delivers-promise",
    "craft:appeal-engagement-satisfaction",
    "craft:surfaces",
    "craft:tags-not-essential",
  ];
  const ordered = [
    ...preferredIds.map((id) => usable.find((claim) => claim.id === id)).filter(Boolean),
    ...usable.filter((claim) => !preferredIds.includes(claim.id)),
  ].slice(0, limit) as typeof usable;
  return ordered.map((claim) => ({
    kind: "craft" as const,
    title: "YouTube craft — not this channel's data",
    body: claim.text,
    evidence: [claim.provenance.url ?? claim.provenance.sourceType],
    claimIds: [claim.id],
  }));
}

export function recommendRescue(
  catalog: CatalogIntelligenceRow[],
  limit = 5,
  options: RescueOptions = {},
): IntelligenceRecommendation[] {
  const out: IntelligenceRecommendation[] = [];
  for (const row of catalog) {
    const result = rescueEligible(row, catalog, options);
    if (!result.ok) continue;
    out.push({
      kind: "rescue",
      title: row.title,
      body: "Viewers stayed, but too few clicked. A new title and thumbnail could fix that.",
      evidence: result.evidence,
      claimIds: ["craft:packaging", "craft:retention-is-content"],
      youtubeVideoId: row.youtubeVideoId,
    });
  }
  return out.slice(0, limit);
}

export function recommendForHome(input: {
  bundle: IntelligenceBundle;
  catalog: CatalogIntelligenceRow[];
  learnFromNonPublic?: boolean;
}): IntelligenceRecommendation[] {
  const rescue = recommendRescue(input.catalog, undefined, { learnFromNonPublic: input.learnFromNonPublic });
  return rescue;
}

export function recommendationLooksChannelSpecific(rec: IntelligenceRecommendation): boolean {
  if (rec.kind === "craft") {
    const text = `${rec.title} ${rec.body}`;
    if (/not this channel/i.test(text)) return false;
    return /\byour (ctr|hold|catalog)\b/i.test(text);
  }
  return rec.kind === "rescue" || rec.kind === "packaging_pattern";
}

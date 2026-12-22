import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { syncVerifiedLessons } from "@/lib/brain/lessons";
import { syncMatchedVideoOutcomes } from "@/lib/brain/video-outcomes";
import { holdMediansByFormat } from "@/lib/intelligence/hold";
import {
  impressionWeightedCtr,
  isBrowseTrafficSource,
  isSearchTrafficSource,
} from "@/lib/youtube/reach";

function median(values: number[]) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function isPublic(row: { visibility?: string | null; privacyStatus?: string | null }) {
  return (row.privacyStatus ?? row.visibility) === "public";
}

function isVodFormat(row: { catalogKind?: string | null }) {
  return row.catalogKind === "regular" || row.catalogKind === "short";
}

export async function recomputeBrain(channelId: string) {
  const db = getDb();
  const [channel] = await db
    .select()
    .from(schema.channels)
    .where(eq(schema.channels.id, channelId))
    .limit(1);
  const catalog = await db
    .select()
    .from(schema.youtubeVideos)
    .where(eq(schema.youtubeVideos.channelId, channelId));
  const reach = await db
    .select()
    .from(schema.reachDaily)
    .where(eq(schema.reachDaily.channelId, channelId));

  const learnFromNonPublic = Boolean(channel?.learnFromNonPublic);
  const performanceCatalog = (learnFromNonPublic ? catalog : catalog.filter(isPublic)).filter(isVodFormat);
  const performanceIds = new Set(performanceCatalog.map((row) => row.youtubeVideoId));
  // Reach follows the learning set: livestreams/replays and unknown ids never enter CTR, even with non-public on.
  const performanceReach = reach.filter((row) => performanceIds.has(row.youtubeVideoId));

  const holds = holdMediansByFormat(performanceCatalog);
  const durations = performanceCatalog
    .map((row) => row.durationS)
    .filter((value): value is number => value != null);
  const shortIds = new Set(
    performanceCatalog.filter((row) => row.catalogKind === "short").map((row) => row.youtubeVideoId),
  );
  const regularIds = new Set(
    performanceCatalog.filter((row) => row.catalogKind === "regular").map((row) => row.youtubeVideoId),
  );
  const shortReach = performanceReach.filter((row) => shortIds.has(row.youtubeVideoId));
  const regularReach = performanceReach.filter((row) => regularIds.has(row.youtubeVideoId));
  // Mixed is a catalog fact. Hold coverage on one format must not unlock one combined CTR ladder (FMT1/FMT2).
  const formatsMixed = holds.mixed || (shortIds.size > 0 && regularIds.size > 0);
  const reachImpressions = performanceReach.reduce((sum, row) => sum + (row.impressions ?? 0), 0);
  const reachImpressionsShort = shortReach.reduce((sum, row) => sum + (row.impressions ?? 0), 0);
  const reachImpressionsRegular = regularReach.reduce((sum, row) => sum + (row.impressions ?? 0), 0);
  const browseCtrMedian = impressionWeightedCtr(
    performanceReach.filter((row) => isBrowseTrafficSource(row.trafficSourceType)),
  );
  const searchCtrMedian = impressionWeightedCtr(
    performanceReach.filter((row) => isSearchTrafficSource(row.trafficSourceType)),
  );
  const browseCtrMedianShort = impressionWeightedCtr(
    shortReach.filter((row) => isBrowseTrafficSource(row.trafficSourceType)),
  );
  const searchCtrMedianShort = impressionWeightedCtr(
    shortReach.filter((row) => isSearchTrafficSource(row.trafficSourceType)),
  );
  const browseCtrMedianRegular = impressionWeightedCtr(
    regularReach.filter((row) => isBrowseTrafficSource(row.trafficSourceType)),
  );
  const searchCtrMedianRegular = impressionWeightedCtr(
    regularReach.filter((row) => isSearchTrafficSource(row.trafficSourceType)),
  );

  const kindCounts = catalog.reduce(
    (acc, row) => {
      const kind = row.catalogKind ?? "regular";
      acc[kind] = (acc[kind] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );
  const visibilityCounts = catalog.reduce(
    (acc, row) => {
      const vis = row.privacyStatus ?? row.visibility ?? "unknown";
      acc[vis] = (acc[vis] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );
  const learningKindCounts = performanceCatalog.reduce(
    (acc, row) => {
      const kind = row.catalogKind ?? "regular";
      acc[kind] = (acc[kind] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );
  const packaging = {
    reachPending: performanceReach.length === 0,
    reachImpressions,
    reachImpressionsShort,
    reachImpressionsRegular,
    videoN: catalog.length,
    learningVideoN: performanceCatalog.length,
    learnFromNonPublic,
    learningVisibility: learnFromNonPublic ? "all" : "public",
    kindCounts,
    learningKindCounts,
    visibilityCounts,
    browseCtrMedian: formatsMixed ? null : browseCtrMedian,
    searchCtrMedian: formatsMixed ? null : searchCtrMedian,
    browseCtrMedianShort,
    searchCtrMedianShort,
    browseCtrMedianRegular,
    searchCtrMedianRegular,
    formatsMixed,
    faceThumbShare:
      performanceCatalog.length === 0
        ? null
        : performanceCatalog.filter((row) => row.hasFaceThumb).length / performanceCatalog.length,
    note: "CTR is packaging. Public regular+Shorts only unless learn_from_non_public is on. Replays/livestreams are catalog facts, not the learning set. Never a forecast.",
  };
  const content = {
    holdMedian: holds.holdMedian,
    holdMedianShort: holds.holdMedianShort,
    holdMedianRegular: holds.holdMedianRegular,
    holdNShort: holds.holdNShort,
    holdNRegular: holds.holdNRegular,
    holdFormatsMixed: holds.mixed,
    durationMedianS: median(durations),
    note: holds.mixed
      ? "Retention is content. Shorts and long-form hold are stored separately. Not one ladder."
      : "Retention is content.",
  };
  const structure = {
    captionAligned: false,
    note: "Section-level drop-offs wait for youtube.force-ssl + captions.download.",
  };
  const creator = {
    titleLengthMedian: median(performanceCatalog.map((row) => row.title.length)),
  };

  await db
    .insert(schema.brainProfiles)
    .values({
      channelId,
      packagingJson: packaging,
      contentJson: content,
      structureJson: structure,
      creatorJson: creator,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: schema.brainProfiles.channelId,
      set: {
        packagingJson: packaging,
        contentJson: content,
        structureJson: structure,
        creatorJson: creator,
        updatedAt: new Date(),
      },
    });

  await db
    .update(schema.channels)
    .set({ brainReadyAt: new Date() })
    .where(eq(schema.channels.id, channelId));

  await syncVerifiedLessons(
    channelId,
    packaging as unknown as Record<string, unknown>,
    content as unknown as Record<string, unknown>,
  );
  await syncMatchedVideoOutcomes(channelId);

  return { packaging, content, structure, creator };
}

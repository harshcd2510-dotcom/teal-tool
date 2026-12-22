import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  formatImpressions,
  formatStoredCtr,
  impressionWeightedCtr,
  isBrowseTrafficSource,
  isSearchTrafficSource,
} from "@/lib/youtube/reach";

import { judgePublishedOutcome, hasRecommendChooseLoop, mayApplyAsChannelLesson } from "@/lib/intelligence/learning";
import { MIN_VIDEO_IMPRESSIONS } from "@/lib/intelligence/thresholds";
import { readBrainFacts, type BrainFacts } from "@/lib/intelligence/verified-lessons";

export { MIN_VIDEO_IMPRESSIONS };

export type VideoOutcomeFacts = {
  youtubeVideoId: string;
  impressions: number;
  browseCtr: number | null;
  searchCtr: number | null;
  hold: number | null;
  catalogKind: string | null;
};

function factsEqual(a: VideoOutcomeFacts, b: VideoOutcomeFacts) {
  return (
    a.youtubeVideoId === b.youtubeVideoId &&
    a.impressions === b.impressions &&
    a.browseCtr === b.browseCtr &&
    a.searchCtr === b.searchCtr &&
    a.hold === b.hold
  );
}

function parseFacts(value: unknown): VideoOutcomeFacts | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.youtubeVideoId !== "string" || !row.youtubeVideoId) return null;
  return {
    youtubeVideoId: row.youtubeVideoId,
    impressions: typeof row.impressions === "number" && Number.isFinite(row.impressions) ? row.impressions : 0,
    browseCtr: typeof row.browseCtr === "number" && Number.isFinite(row.browseCtr) ? row.browseCtr : null,
    searchCtr: typeof row.searchCtr === "number" && Number.isFinite(row.searchCtr) ? row.searchCtr : null,
    hold: typeof row.hold === "number" && Number.isFinite(row.hold) ? row.hold : null,
    catalogKind: typeof row.catalogKind === "string" ? row.catalogKind : null,
  };
}

export function packagingFactReady(facts: VideoOutcomeFacts) {
  return (
    facts.impressions >= MIN_VIDEO_IMPRESSIONS &&
    (facts.browseCtr != null || facts.searchCtr != null)
  );
}

export function contentFactReady(facts: VideoOutcomeFacts) {
  return facts.hold != null;
}

export function hasStoredOutcome(facts: VideoOutcomeFacts) {
  return facts.impressions > 0 || facts.hold != null;
}

function packagingBelief(facts: VideoOutcomeFacts) {
  const browse = formatStoredCtr(facts.browseCtr);
  const search = formatStoredCtr(facts.searchCtr);
  const parts = [
    browse ? `browse CTR ${browse}` : null,
    search ? `search CTR ${search}` : null,
    `${formatImpressions(facts.impressions)} thumbnail impressions`,
  ].filter(Boolean);
  return `Packaging on this published id (${facts.youtubeVideoId}): ${parts.join(" · ")}. CTR is packaging. Cite Reach in words only. Never invent lift or a forecast.`;
}

function contentBelief(facts: VideoOutcomeFacts) {
  return `Hold on this published id (${facts.youtubeVideoId}) is ${Math.round(facts.hold!)}%. Retention is content. Do not turn this into a predicted lift.`;
}

async function loadFacts(
  channelId: string,
  youtubeVideoId: string,
): Promise<VideoOutcomeFacts & { isPublic: boolean }> {
  const db = getDb();
  const [reach, catalog] = await Promise.all([
    db
      .select({
        impressions: schema.reachDaily.impressions,
        impressionsCtr: schema.reachDaily.impressionsCtr,
        trafficSourceType: schema.reachDaily.trafficSourceType,
      })
      .from(schema.reachDaily)
      .where(
        and(
          eq(schema.reachDaily.channelId, channelId),
          eq(schema.reachDaily.youtubeVideoId, youtubeVideoId),
        ),
      ),
    db
      .select({
        avgViewPercentage: schema.youtubeVideos.avgViewPercentage,
        catalogKind: schema.youtubeVideos.catalogKind,
        privacyStatus: schema.youtubeVideos.privacyStatus,
        visibility: schema.youtubeVideos.visibility,
      })
      .from(schema.youtubeVideos)
      .where(
        and(
          eq(schema.youtubeVideos.channelId, channelId),
          eq(schema.youtubeVideos.youtubeVideoId, youtubeVideoId),
        ),
      )
      .limit(1),
  ]);
  const impressions = reach.reduce((sum, row) => sum + (row.impressions ?? 0), 0);
  return {
    youtubeVideoId,
    impressions,
    browseCtr: impressionWeightedCtr(reach.filter((row) => isBrowseTrafficSource(row.trafficSourceType))),
    searchCtr: impressionWeightedCtr(reach.filter((row) => isSearchTrafficSource(row.trafficSourceType))),
    hold:
      catalog[0]?.avgViewPercentage == null || !Number.isFinite(catalog[0].avgViewPercentage)
        ? null
        : Math.round(catalog[0].avgViewPercentage * 10) / 10,
    catalogKind: catalog[0]?.catalogKind ?? null,
    isPublic: (catalog[0]?.privacyStatus ?? catalog[0]?.visibility) === "public",
  };
}

async function upsertOutcomeLesson(input: {
  channelId: string;
  videoId: string;
  kind: "packaging" | "content";
  key: string;
  belief: string;
  evidenceN: number;
  applied: boolean;
  confidence: "low" | "medium" | "high";
}) {
  const db = getDb();
  const existing = await db
    .select()
    .from(schema.lessons)
    .where(and(eq(schema.lessons.channelId, input.channelId), eq(schema.lessons.videoId, input.videoId)));
  const prev = existing.find((row) => row.baselineWindow === input.key);
  if (prev) {
    await db
      .update(schema.lessons)
      .set({
        belief: input.belief,
        evidenceN: input.evidenceN,
        confidence: input.confidence,
        applied: input.applied,
      })
      .where(eq(schema.lessons.id, prev.id));
    return;
  }
  await db.insert(schema.lessons).values({
    channelId: input.channelId,
    videoId: input.videoId,
    kind: input.kind,
    belief: input.belief,
    evidenceN: input.evidenceN,
    confidence: input.confidence,
    applied: input.applied,
    baselineWindow: input.key,
  });
}

function formatBaseline(rollup: BrainFacts | null, catalogKind: string | null, selfInRollup: boolean) {
  if (!rollup) return { comparableN: 0, baselineHold: null as number | null, baselineBrowseCtr: null as number | null };
  // The rollup n counts this Video when it is in the learning set. It is not its own comparable.
  const self = selfInRollup ? 1 : 0;
  if (catalogKind === "short") {
    return {
      comparableN: Math.max(0, (rollup.holdNShort ?? rollup.kindCounts.short ?? 0) - self),
      baselineHold: rollup.holdMedianShort,
      baselineBrowseCtr: rollup.browseCtrMedianShort,
    };
  }
  if (catalogKind === "regular") {
    return {
      comparableN: Math.max(0, (rollup.holdNRegular ?? rollup.kindCounts.regular ?? 0) - self),
      baselineHold: rollup.holdMedianRegular,
      baselineBrowseCtr: rollup.browseCtrMedianRegular,
    };
  }
  return { comparableN: 0, baselineHold: null, baselineBrowseCtr: null };
}

/** Recommend → choose explains an outcome only when it happened before the publish being judged. */
function stagesBeforePublish<T extends { stage: string; at: Date }>(rows: T[]): T[] {
  const published = rows.filter((row) => row.stage === "published").map((row) => row.at.getTime());
  if (published.length === 0) return rows;
  const cutoff = Math.max(...published);
  return rows.filter((row) => row.at.getTime() <= cutoff);
}

function judgmentStatus(value: unknown): "silence" | "observation" | "hypothesis" | "lesson" | "revoke" | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const status = (value as Record<string, unknown>).status;
  if (
    status === "silence" ||
    status === "observation" ||
    status === "hypothesis" ||
    status === "lesson" ||
    status === "revoke"
  ) {
    return status;
  }
  return undefined;
}

export async function syncMatchedVideoOutcomes(channelId: string, videoId?: string) {
  const db = getDb();
  const [profile] = await db
    .select({
      packagingJson: schema.brainProfiles.packagingJson,
      contentJson: schema.brainProfiles.contentJson,
    })
    .from(schema.brainProfiles)
    .where(eq(schema.brainProfiles.channelId, channelId))
    .limit(1);
  const packagingJson = (profile?.packagingJson as Record<string, unknown> | undefined) ?? {};
  const learnsFromAll = packagingJson.learningVisibility === "all" || packagingJson.learnFromNonPublic === true;
  const rollup = profile
    ? readBrainFacts(
        (profile.packagingJson as Record<string, unknown>) ?? {},
        (profile.contentJson as Record<string, unknown>) ?? {},
      )
    : null;
  const matched = await db
    .select({
      id: schema.videos.id,
      youtubeVideoId: schema.videos.youtubeVideoId,
    })
    .from(schema.videos)
    .where(eq(schema.videos.channelId, channelId));
  const rows = matched.filter((row) => {
    if (!row.youtubeVideoId) return false;
    if (videoId && row.id !== videoId) return false;
    return true;
  });

  for (const video of rows) {
    const youtubeVideoId = video.youtubeVideoId;
    if (!youtubeVideoId) continue;
    const { isPublic, ...facts } = await loadFacts(channelId, youtubeVideoId);
    if (!hasStoredOutcome(facts)) continue;

    const interventions = await db
      .select()
      .from(schema.interventions)
      .where(eq(schema.interventions.videoId, video.id));
    const lastMetrics = interventions
      .filter((row) => row.stage === "metrics")
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .at(-1);
    const previous = parseFacts(lastMetrics?.afterJson);
    if (!previous || !factsEqual(previous, facts)) {
      await db.insert(schema.interventions).values({
        videoId: video.id,
        stage: "metrics",
        block: "publish",
        actor: "system",
        afterJson: {
          ...facts,
          packagingReady: packagingFactReady(facts),
          contentReady: contentFactReady(facts),
        },
      });
    }

    const lessonReady = packagingFactReady(facts) || contentFactReady(facts);
    if (!lessonReady) continue;

    const lastLesson = interventions
      .filter((row) => row.stage === "lesson")
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .at(-1);
    const lastLessonFacts = parseFacts(lastLesson?.afterJson);
    const previousJudgment = judgmentStatus(
      lastLesson?.afterJson && typeof lastLesson.afterJson === "object" && !Array.isArray(lastLesson.afterJson)
        ? (lastLesson.afterJson as Record<string, unknown>).judgment
        : undefined,
    );
    // Revoke is sticky: any earlier revoke on this Video keeps its lesson off (no creator re-enable path yet).
    const revoked = interventions.some(
      (row) =>
        row.stage === "lesson" &&
        row.afterJson != null &&
        typeof row.afterJson === "object" &&
        !Array.isArray(row.afterJson) &&
        judgmentStatus((row.afterJson as Record<string, unknown>).judgment) === "revoke",
    );
    const baseline = formatBaseline(
      rollup,
      facts.catalogKind,
      facts.hold != null && (isPublic || learnsFromAll),
    );
    const judgment = judgePublishedOutcome({
      comparableN: baseline.comparableN,
      impressions: facts.impressions,
      thisHold: facts.hold,
      baselineHold: baseline.baselineHold,
      thisBrowseCtr: facts.browseCtr,
      baselineBrowseCtr: baseline.baselineBrowseCtr,
      previousJudgment,
      hadRecommendChoose: hasRecommendChooseLoop(stagesBeforePublish(interventions)),
      revoked,
    });
    const apply = mayApplyAsChannelLesson(judgment);
    const confidence = apply && judgment.status === "lesson" ? judgment.confidence : "low";

    if (packagingFactReady(facts)) {
      await upsertOutcomeLesson({
        channelId,
        videoId: video.id,
        kind: "packaging",
        key: "outcome:packaging",
        belief: packagingBelief(facts),
        evidenceN: Math.max(1, baseline.comparableN),
        // The judgment only ever earns a lesson on hold. One Video's CTR is never an applied channel lesson.
        applied: false,
        confidence: "low",
      });
    }
    if (contentFactReady(facts)) {
      await upsertOutcomeLesson({
        channelId,
        videoId: video.id,
        kind: "content",
        key: "outcome:content",
        belief: apply && judgment.status === "lesson" ? judgment.text : contentBelief(facts),
        evidenceN: Math.max(1, baseline.comparableN),
        applied: apply,
        confidence,
      });
    }

    if (judgment.status === "revoke") {
      await db
        .update(schema.lessons)
        .set({ applied: false, confidence: "low" })
        .where(eq(schema.lessons.videoId, video.id));
    }
    // Also record a judgment change with unchanged facts (a baseline shift can revoke), or a sticky
    // revoke would have nothing to find on the next sync.
    if (!lastLessonFacts || !factsEqual(lastLessonFacts, facts) || previousJudgment !== judgment.status) {
      await db.insert(schema.interventions).values({
        videoId: video.id,
        stage: "lesson",
        block: "publish",
        actor: "system",
        afterJson: { ...facts, judgment },
      });
    }
  }
}

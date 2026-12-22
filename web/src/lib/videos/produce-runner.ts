import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  clipEngine,
  kitEngine,
  packageEngine,
  researchDigest,
  researchEngine,
  retitleAroundThumbnails,
  scriptEngine,
  thumbnailEngine,
} from "@/lib/engines";
import { creatorBrief } from "@/lib/engines/prompt";
import { summarizeQuality, withQualityLog } from "@/lib/llm/quality-log";
import { getOwnedVideo } from "@/lib/videos/access";
import { renderHomePackageThumbs } from "@/lib/videos/package-thumbs";
import { activeBest, activeProduceHold, finishProduceBest, recordProduceBestAnswers, withBestScope } from "@/lib/llm/best";
import { recordProduceChoiceEventsIfCommitted } from "@/lib/videos/produce-choice-commit";
import {
  applyStageClaim,
  applyStageFailed,
  applyStageReady,
  applyStageRetry,
  canClaimStage,
  hydrateProduceProgress,
  isAllStagesReady,
  isProduceStage,
  isRedoableRecord,
  isRetryableRecord,
  ownsStageClaim,
  PRODUCE_STAGES,
  STALE_BUILDING_MS,
  type ProduceProgress,
  type ProduceStage,
} from "@/lib/videos/produce-progress";
import { loadEngineContext } from "@/lib/videos/engine-context";
import { pickEngineVoiceClaims, toIntelligenceClaims } from "@/lib/voice/derive-claims";
import type { VoiceClaimDraft } from "@/lib/voice/types";
import {
  buildEditPlan,
  buildResearchPack,
  buildVideoContract,
} from "@/lib/videos/package-builders";
import {
  lengthPreset,
  parseLengthKey,
  type ContextAttachment,
  type RelatedVideoCard,
  type ResearchPack,
} from "@/lib/videos/production-package";
import { selectRelatedCatalogVideos } from "@/lib/videos/related-from-catalog";
import { mergeSeededResearch, seededResearch } from "@/lib/research/video-seed";
import { trimItemsToChannelBudget } from "@/lib/reference-library/context-chip";
import {
  listDiscoveredVideosForChannels,
  listVideoLibraryEvidenceItems,
  searchCollectionEvidence,
  trackedChannelYoutubeIds,
} from "@/lib/reference-library";

/**
 * Stage claim protocol (Inngest + after() dual-start safe):
 *
 * | State            | Action                                              |
 * |------------------|-----------------------------------------------------|
 * | idle/queued      | claim → building (FOR UPDATE, single winner)        |
 * | failed           | claim → building (retry path)                       |
 * | building (fresh) | skip — peer worker owns the stage                   |
 * | building (stale) | reclaim → building (worker died mid-stage)          |
 * | ready            | skip — never re-run expensive engines               |
 *
 * Loser workers reload persisted JSON after a failed claim. If the stage became
 * ready while waiting for the row lock, the loop continues to downstream stages
 * instead of exiting early. in_flight exit is intentional deferral to the owner;
 * progress GET resumes stale or orphaned queued work.
 *
 * Attempt fencing: after the row lock is released, only the worker whose
 * claimedAttempt still matches the persisted building record may persist
 * artifacts or mark the stage ready/failed. Artifact writes happen inside the
 * same FOR UPDATE transaction as the ownership check. A stale owner that
 * finishes late is ignored and cannot overwrite a reclaimed run.
 */

export type ProduceRunResult = {
  videoId: string;
  progress: ProduceProgress;
  skipped?: "missing" | "forbidden" | "locked" | "blocked" | "in_flight" | "complete" | "stale_owner";
  failedStage?: ProduceStage;
};

type StageGuard = {
  videoId: string;
  stage: ProduceStage;
  claimedAttempt: number;
};

class StageOwnershipLostError extends Error {
  constructor() {
    super("Stage claim was superseded by another worker");
    this.name = "StageOwnershipLostError";
  }
}

export type ProduceRunnerOptions = {
  videoId: string;
  userId?: string;
  fromStage?: ProduceStage;
  /** Test-only: throw after claiming this stage, before artifacts are written. */
  failStage?: ProduceStage;
  staleMs?: number;
};

type VideoRow = typeof schema.videos.$inferSelect;

function videoVoiceClaims(video: VideoRow) {
  const contextAttachments = (video.contextJson as ContextAttachment[] | null) ?? [];
  return toIntelligenceClaims({
    drafts: pickEngineVoiceClaims(
      contextAttachments
        .map((file) => file.voice?.claims ?? [])
        .filter((rows) => rows.length > 0)
        .map((rows) =>
          rows.map((row) => ({
            key: row.key as VoiceClaimDraft["key"],
            text: row.text,
            evidence: row.evidence,
          })),
        ),
    ),
    scope: "video",
    channelId: video.channelId,
  });
}

function engineContextOptions(video: VideoRow) {
  return {
    channelMemoryOn: video.channelMemoryOn !== false,
    videoVoice: videoVoiceClaims(video),
    videoId: video.id,
    topic: video.topicInput,
  };
}

async function loadVideoForUpdate(
  tx: ReturnType<typeof getDb>,
  videoId: string,
): Promise<VideoRow | null> {
  await tx.execute(sql`SELECT id FROM videos WHERE id = ${videoId} FOR UPDATE`);
  const [video] = await tx.select().from(schema.videos).where(eq(schema.videos.id, videoId)).limit(1);
  return video ?? null;
}

function progressFromVideo(video: VideoRow): ProduceProgress {
  return hydrateProduceProgress({
    produceProgressJson: video.produceProgressJson,
    status: video.status,
    researchJson: video.researchJson,
    kitJson: video.kitJson,
  });
}

function nextStatus(video: VideoRow, progress: ProduceProgress): VideoRow["status"] {
  if (video.status === "filming" || video.status === "published" || video.status === "learning") {
    return video.status;
  }
  return isAllStagesReady(progress) ? "cut_ready" : "producing";
}


async function withVideoLock<T>(
  videoId: string,
  fn: (tx: ReturnType<typeof getDb>, video: VideoRow) => Promise<T>,
): Promise<T | null> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const video = await loadVideoForUpdate(tx as unknown as ReturnType<typeof getDb>, videoId);
    if (!video) return null;
    return fn(tx as unknown as ReturnType<typeof getDb>, video);
  });
}

type ClaimAttempt =
  | { ok: true; progress: ProduceProgress; video: VideoRow }
  | { ok: false; reason: "missing" | "ready" | "in_flight" | "blocked"; progress?: ProduceProgress };

async function claimStage(
  videoId: string,
  stage: ProduceStage,
  staleMs: number,
): Promise<ClaimAttempt> {
  const claimed = await withVideoLock(videoId, async (tx, video) => {
    const progress = progressFromVideo(video);
    const decision = canClaimStage(progress, stage, Date.now(), staleMs);
    if (!decision.ok) return { ok: false as const, reason: decision.reason, progress, video };
    const next = applyStageClaim(progress, stage);
    await tx
      .update(schema.videos)
      .set({
        produceProgressJson: next,
        // Keep filming/published/learning; only pre-film videos show "producing".
        status: nextStatus(video, next),
        updatedAt: new Date(),
      })
      .where(eq(schema.videos.id, videoId));
    return { ok: true as const, progress: next, video };
  });
  if (!claimed) return { ok: false, reason: "missing" };
  if (!claimed.ok) return { ok: false, reason: claimed.reason, progress: claimed.progress };
  return claimed;
}

async function reloadVideoProgress(videoId: string): Promise<ProduceProgress | null> {
  const db = getDb();
  const [video] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)).limit(1);
  if (!video) return null;
  return progressFromVideo(video);
}

async function persistIfOwner(
  guard: StageGuard,
  persist: (tx: ReturnType<typeof getDb>, video: VideoRow) => Promise<void>,
): Promise<void> {
  const result = await withVideoLock(guard.videoId, async (tx, video) => {
    if (!ownsStageClaim(progressFromVideo(video), guard.stage, guard.claimedAttempt)) {
      throw new StageOwnershipLostError();
    }
    await persist(tx, video);
    return true as const;
  });
  if (result == null) {
    throw new StageOwnershipLostError();
  }
}

async function commitStageOutcome(
  videoId: string,
  stage: ProduceStage,
  claimedAttempt: number,
  progress: ProduceProgress,
  extra?: Partial<VideoRow>,
): Promise<"committed" | "stale_owner" | "missing"> {
  const result = await withVideoLock(videoId, async (tx, video) => {
    const current = progressFromVideo(video);
    if (!ownsStageClaim(current, stage, claimedAttempt)) {
      return "stale_owner" as const;
    }
    await tx
      .update(schema.videos)
      .set({
        produceProgressJson: progress,
        status: nextStatus(video, progress),
        updatedAt: new Date(),
        ...extra,
      })
      .where(eq(schema.videos.id, videoId));
    return "committed" as const;
  });
  return result ?? "missing";
}

function failStageFromEnv(): ProduceStage | null {
  const raw = process.env.TEAL_PRODUCE_FAIL_STAGE?.trim().toLowerCase();
  if (!raw) return null;
  return isProduceStage(raw) ? raw : null;
}

/** The creator brief for producers outside the shared engine payload (Research, Kit). */
async function creatorBriefForVideo(video: VideoRow, userId: string): Promise<string> {
  const engine = await loadEngineContext(video.channelId, userId, engineContextOptions(video));
  return creatorBrief({
    ...engine,
    topic: video.topicInput,
    kind: video.kind === "partial_tool" ? "partial_tool" : "next",
    channelMemoryOn: video.channelMemoryOn !== false,
  });
}

async function executeResearch(video: VideoRow, userId: string, guard: StageGuard) {
  const db = getDb();
  const channelMemoryOn = video.channelMemoryOn !== false;
  const lengthKey = parseLengthKey(video.targetLengthKey);
  const preset = lengthPreset(lengthKey);
  const contract =
    (video.contractJson as ReturnType<typeof buildVideoContract> | null) ??
    buildVideoContract({
      topic: video.topicInput,
      notes: video.notes,
      format: preset.format,
      durationHint: preset.label,
      targetWordCount: preset.words,
      channelMemoryOn,
    });
  const catalogRows = video.channelId
    ? await db
        .select({
          youtubeVideoId: schema.youtubeVideos.youtubeVideoId,
          title: schema.youtubeVideos.title,
          thumbUrl: schema.youtubeVideos.thumbUrl,
          publishedAt: schema.youtubeVideos.publishedAt,
          viewCount: schema.youtubeVideos.viewCount,
          avgViewPercentage: schema.youtubeVideos.avgViewPercentage,
        })
        .from(schema.youtubeVideos)
        .where(eq(schema.youtubeVideos.channelId, video.channelId))
    : [];
  const relatedVideos = selectRelatedCatalogVideos(video.topicInput, catalogRows);
  const contextAttachments = (video.contextJson as ContextAttachment[] | null) ?? [];
  const libraryAttached = await listVideoLibraryEvidenceItems(db, userId, video.id);
  const attachedChannelIds = trackedChannelYoutubeIds(libraryAttached.items);
  const discovered = await listDiscoveredVideosForChannels(db, attachedChannelIds);
  const libraryHits = searchCollectionEvidence({
    query: video.topicInput,
    items: trimItemsToChannelBudget({ query: video.topicInput, items: libraryAttached.items, videos: discovered }),
    discovered,
    publicByYoutubeId: libraryAttached.publicByYoutubeId,
  });
  const libraryRelated: RelatedVideoCard[] = libraryHits
    .filter((hit) => hit.url && (hit.kind === "video" || hit.kind === "discovered_video" || hit.kind === "channel"))
    .map((hit) => ({
      title: hit.title,
      viewsLabel: undefined,
      covers: "Library Context — public reference, not owned Channel Brain.",
      opportunity: "",
      url: hit.url ?? undefined,
      thumbUrl: hit.thumbUrl ?? undefined,
    }));
  const base = buildResearchPack({
    topic: video.topicInput,
    notes: video.notes,
    sourceUrl: video.sourceUrl,
    contract,
    chosenTitle: null,
    relatedVideos: [...libraryRelated, ...relatedVideos],
    contextAttachments,
    libraryAttachments: libraryHits.map((item) => ({
      title: item.title || item.url || item.kind,
      kind: item.kind,
      notes: item.notes,
      url: item.url,
    })),
  });
  // Produced from a Research tool run: keep that research (no second search or model call).
  const seeded = seededResearch(video.researchJson);
  // Research picks the promise every later stage follows, so it is written for THIS creator.
  const creator = seeded ? null : await creatorBriefForVideo(video, userId);
  const research = seeded
    ? mergeSeededResearch(seeded, base)
    : await researchEngine({
        creator,
        base,
        topic: video.topicInput,
        notes: video.notes,
        sourceUrl: video.sourceUrl,
        contextAttachments,
        libraryNotes: libraryHits
          .map((hit) => [hit.title, hit.notes?.trim() ? `your note: ${hit.notes.trim()}` : ""].filter(Boolean).join(" — "))
          .filter(Boolean),
        tier: video.generationTier === "quality" ? "quality" : "instant",
      });
  await persistIfOwner(guard, async (tx) => {
    await tx
      .update(schema.videos)
      .set({
        contractJson: contract,
        researchJson: research,
        updatedAt: new Date(),
      })
      .where(eq(schema.videos.id, video.id));
  });
}

async function executeThumbnail(video: VideoRow, userId: string, guard: StageGuard) {
  const channelMemoryOn = video.channelMemoryOn !== false;
  const lengthKey = parseLengthKey(video.targetLengthKey);
  const preset = lengthPreset(lengthKey);
  const { brain, identity, lessons, intelligence, voice } = await loadEngineContext(
    video.channelId,
    userId,
    { ...engineContextOptions(video), describeThumbnails: true },
  );
  const engineCtx = {
    topic: video.topicInput,
    notes: video.notes ?? undefined,
    sourceUrl: video.sourceUrl ?? undefined,
    kind: video.kind === "partial_tool" ? ("partial_tool" as const) : ("next" as const),
    brain,
    identity,
    tier: (video.generationTier === "quality" ? "quality" : "instant") as "quality" | "instant",
    allowCreatorFaceInBroll: false,
    lessons,
    intelligence,
    // Titles and thumbnail text use the creator's language (the copy line), not the spoken-voice block.
    voice: voice?.copy ? { block: "", keepPhrases: voice.keepPhrases, copy: voice.copy } : null,
    channelMemoryOn,
    format: preset.format,
    targetLengthKey: lengthKey,
    targetWordCount: preset.words,
    durationHint: preset.label,
    research: researchDigest(video.researchJson as ResearchPack | null),
  };
  const drafted = await packageEngine(engineCtx);
  const thumbs = await thumbnailEngine({ ...engineCtx, packages: drafted });
  const packages = await retitleAroundThumbnails(engineCtx, drafted, thumbs);
  const thumbBySlot = new Map(thumbs.map((item) => [item.slot, item]));

  await persistIfOwner(guard, async (tx) => {
    await tx.delete(schema.packages).where(eq(schema.packages.videoId, video.id));
    const insertedPackages = await tx
      .insert(schema.packages)
      .values(
        packages.map((item) => ({
          videoId: video.id,
          slot: item.slot,
          title: item.title,
          thumbSpecJson: thumbBySlot.get(item.slot) ?? null,
          job: item.job,
          why: item.why,
          recommended: item.recommended,
          chosen: item.recommended,
        })),
      )
      .returning();
    const chosen = insertedPackages.find((item) => item.chosen) ?? insertedPackages[0];
    await tx
      .update(schema.videos)
      .set({ selectedPackageId: chosen?.id ?? null, updatedAt: new Date() })
      .where(eq(schema.videos.id, video.id));

    const existing = await tx
      .select({ id: schema.interventions.id })
      .from(schema.interventions)
      .where(eq(schema.interventions.videoId, video.id))
      .limit(1);
    if (existing.length === 0) {
      await tx.insert(schema.interventions).values([
        {
          videoId: video.id,
          stage: "recommended",
          block: "package",
          actor: "system",
          afterJson: packages,
        },
        {
          videoId: video.id,
          stage: "chose",
          block: "package",
          actor: "system",
          afterJson: { packageId: chosen?.id, title: chosen?.title, job: chosen?.job },
        },
      ]);
    }
  });
}

async function executeScript(video: VideoRow, userId: string, guard: StageGuard) {
  const db = getDb();
  const channelMemoryOn = video.channelMemoryOn !== false;
  const lengthKey = parseLengthKey(video.targetLengthKey);
  const preset = lengthPreset(lengthKey);
  const { brain, identity, lessons, intelligence, voice } = await loadEngineContext(
    video.channelId,
    userId,
    engineContextOptions(video),
  );
  const packages = await db.select().from(schema.packages).where(eq(schema.packages.videoId, video.id));
  const recommended =
    packages.find((item) => item.chosen) ?? packages.find((item) => item.recommended) ?? packages[0];
  const engineCtx = {
    topic: video.topicInput,
    notes: video.notes ?? undefined,
    sourceUrl: video.sourceUrl ?? undefined,
    kind: video.kind === "partial_tool" ? ("partial_tool" as const) : ("next" as const),
    brain,
    identity,
    tier: (video.generationTier === "quality" ? "quality" : "instant") as "quality" | "instant",
    allowCreatorFaceInBroll: false,
    lessons,
    intelligence,
    voice,
    // A Best Produce held at the voice price (Best · 20) pays for a second pass that rewrites the script in
    // the creator's voice.
    voicePolish: activeBest("script")?.voicePass === true,
    channelMemoryOn,
    format: preset.format,
    targetLengthKey: lengthKey,
    targetWordCount: preset.words,
    durationHint: preset.label,
    selectedPackage: recommended
      ? {
          slot: recommended.slot,
          title: recommended.title,
          job: recommended.job,
          why: recommended.why ?? "",
          recommended: recommended.recommended,
        }
      : undefined,
    research: researchDigest(video.researchJson as ResearchPack | null),
  };
  const sections = await scriptEngine(engineCtx);
  await persistIfOwner(guard, async (tx) => {
    await tx.delete(schema.sections).where(eq(schema.sections.videoId, video.id));
    const insertedSections = await tx
      .insert(schema.sections)
      .values(
        sections.map((item) => ({
          videoId: video.id,
          idx: item.idx,
          startLabel: item.startLabel,
          estS: item.estS,
          title: item.title,
          talkingPoints: item.talkingPoints,
          fullScript: item.fullScript,
          visualCue: item.visualCue,
        })),
      )
      .returning();

    const hook = insertedSections[0];
    const [alreadyHook] = await tx
      .select({ id: schema.interventions.id })
      .from(schema.interventions)
      .where(and(eq(schema.interventions.videoId, video.id), eq(schema.interventions.block, "hook")))
      .limit(1);
    if (!alreadyHook) {
      await tx.insert(schema.interventions).values({
        videoId: video.id,
        stage: "recommended",
        block: "hook",
        actor: "system",
        afterJson: { sectionId: hook?.id, title: hook?.title },
      });
    }
  });
}

async function executeEdit(video: VideoRow, userId: string, guard: StageGuard) {
  const db = getDb();
  const channelMemoryOn = video.channelMemoryOn !== false;
  const lengthKey = parseLengthKey(video.targetLengthKey);
  const preset = lengthPreset(lengthKey);
  const { brain, identity, suggestBroll, lessons, intelligence } = await loadEngineContext(
    video.channelId,
    userId,
    engineContextOptions(video),
  );
  const packages = await db.select().from(schema.packages).where(eq(schema.packages.videoId, video.id));
  const sections = await db.select().from(schema.sections).where(eq(schema.sections.videoId, video.id));
  const recommended =
    packages.find((item) => item.chosen) ?? packages.find((item) => item.recommended) ?? packages[0];
  const engineCtx = {
    topic: video.topicInput,
    notes: video.notes ?? undefined,
    sourceUrl: video.sourceUrl ?? undefined,
    kind: video.kind === "partial_tool" ? ("partial_tool" as const) : ("next" as const),
    brain,
    identity,
    tier: (video.generationTier === "quality" ? "quality" : "instant") as "quality" | "instant",
    allowCreatorFaceInBroll: false,
    lessons,
    intelligence,
    channelMemoryOn,
    format: preset.format,
    targetLengthKey: lengthKey,
    targetWordCount: preset.words,
    durationHint: preset.label,
    selectedPackage: recommended
      ? {
          slot: recommended.slot,
          title: recommended.title,
          job: recommended.job,
          why: recommended.why ?? "",
          recommended: recommended.recommended,
        }
      : undefined,
  };
  const moments = suggestBroll
    ? await clipEngine({
        ...engineCtx,
        // B-roll is planned against the script as written and the Research it was built from.
        sections: sections.map((item) => ({ idx: item.idx, title: item.title, talkingPoints: item.talkingPoints, fullScript: item.fullScript })),
        research: researchDigest(video.researchJson as ResearchPack | null),
      })
    : [];
  const editPlan = buildEditPlan({
    sections: sections.map((item) => ({
      idx: item.idx,
      title: item.title,
      startLabel: item.startLabel,
      estS: item.estS,
      visualCue: item.visualCue,
    })),
    moments: moments.map((item) => ({
      sectionIdx: item.sectionIdx,
      title: item.title,
      kind: item.kind,
      prompt: item.prompt,
    })),
  });

  await persistIfOwner(guard, async (tx) => {
    await tx.delete(schema.brollMoments).where(eq(schema.brollMoments.videoId, video.id));
    const sectionByIdx = new Map(sections.map((item) => [item.idx, item.id]));
    const linkedMoments = moments.filter((item) => sectionByIdx.has(item.sectionIdx));
    if (linkedMoments.length > 0) {
      await tx.insert(schema.brollMoments).values(
        linkedMoments.map((item) => ({
          videoId: video.id,
          sectionId: sectionByIdx.get(item.sectionIdx)!,
          kind: item.kind,
          title: item.title,
          prompt: item.prompt,
          clipSpecJson: item,
          status: "idle" as const,
        })),
      );
    }
    await tx
      .update(schema.videos)
      .set({ editPlanJson: editPlan, updatedAt: new Date() })
      .where(eq(schema.videos.id, video.id));
  });
}

async function executeKit(video: VideoRow, userId: string, guard: StageGuard) {
  const db = getDb();
  const engine = await loadEngineContext(video.channelId, userId, engineContextOptions(video));
  const { includePublishSources } = engine;
  const packages = await db.select().from(schema.packages).where(eq(schema.packages.videoId, video.id));
  const sections = await db.select().from(schema.sections).where(eq(schema.sections.videoId, video.id));
  const recommended =
    packages.find((item) => item.chosen) ?? packages.find((item) => item.recommended) ?? packages[0];
  const research = video.researchJson as ResearchPack | null;
  const kit = await kitEngine({
    title: recommended?.title ?? video.topicInput,
    topic: video.topicInput,
    sections: sections
      .slice()
      .sort((a, b) => a.idx - b.idx)
      .map((item) => ({
        startLabel: item.startLabel,
        title: item.title,
        fullScript: item.fullScript,
        talkingPoints: item.talkingPoints,
      })),
    sourceUrl: video.sourceUrl,
    includePublishSources,
    research: researchDigest(research),
    promise: research?.brief?.promise ?? null,
    sourceUrls: (research?.usefulMaterial ?? []).map((item) => item.url).filter((url): url is string => Boolean(url)),
    tier: video.generationTier === "quality" ? "quality" : "instant",
    creator: creatorBrief({
      ...engine,
      topic: video.topicInput,
      kind: video.kind === "partial_tool" ? "partial_tool" : "next",
      channelMemoryOn: video.channelMemoryOn !== false,
    }),
  });
  await persistIfOwner(guard, async (tx) => {
    await tx
      .update(schema.videos)
      .set({ kitJson: kit, updatedAt: new Date() })
      .where(eq(schema.videos.id, video.id));
  });
}

async function executeStage(stage: ProduceStage, video: VideoRow, userId: string, guard: StageGuard) {
  switch (stage) {
    case "research":
      return executeResearch(video, userId, guard);
    case "thumbnail":
      return executeThumbnail(video, userId, guard);
    case "script":
      return executeScript(video, userId, guard);
    case "edit":
      return executeEdit(video, userId, guard);
    case "kit":
      return executeKit(video, userId, guard);
  }
}

type ProduceRunContext = {
  videoId: string;
  userId: string;
  staleMs: number;
  failAt: ProduceStage | null;
  bestHold: Awaited<ReturnType<typeof activeProduceHold>> | null;
};

/** One stage's outcome: keep going with the next stage, or stop the run with this result. */
export type ProduceStageOutcome =
  | { next: "continue"; progress: ProduceProgress }
  | { next: "stop"; result: ProduceRunResult };

async function settleBest(ctx: ProduceRunContext, outcome: "complete" | "failed") {
  if (!ctx.bestHold) return;
  await finishProduceBest(ctx.bestHold.id, outcome).catch((error) => {
    console.error("Produce Best settle failed", error instanceof Error ? error.message : error);
  });
}

/** Loads the Video, checks ownership and the Best hold. A stop result means nothing should run. */
async function prepareProduceRun(
  options: ProduceRunnerOptions,
): Promise<{ stop: ProduceRunResult } | { ctx: ProduceRunContext; progress: ProduceProgress }> {
  const db = getDb();
  const [initial] = await db.select().from(schema.videos).where(eq(schema.videos.id, options.videoId)).limit(1);
  if (!initial) {
    return { stop: { videoId: options.videoId, progress: hydrateProduceProgress({}), skipped: "missing" } };
  }

  if (options.userId) {
    const owned = await getOwnedVideo(options.userId, options.videoId);
    if (!owned) {
      return { stop: { videoId: options.videoId, progress: progressFromVideo(initial), skipped: "forbidden" } };
    }
  }

  const userId = options.userId ?? initial.userId;
  if (!userId) {
    return { stop: { videoId: options.videoId, progress: progressFromVideo(initial), skipped: "missing" } };
  }

  // Best · 15: stages run with Best routes while the Video's credit hold is still held.
  const bestHold = await activeProduceHold(options.videoId).catch(() => null);
  return {
    ctx: {
      videoId: options.videoId,
      userId,
      staleMs: options.staleMs ?? STALE_BUILDING_MS,
      failAt: options.failStage ?? failStageFromEnv(),
      bestHold,
    },
    progress: progressFromVideo(initial),
  };
}

/** Claim → execute → commit for one stage. Engine errors mark the stage failed and stop the run. */
async function runOneStage(
  ctx: ProduceRunContext,
  stage: ProduceStage,
  current: ProduceProgress,
): Promise<ProduceStageOutcome> {
  const db = getDb();
  const { videoId, userId, bestHold } = ctx;
  let progress = current;
  if (progress.stages[stage].status === "ready") return { next: "continue", progress };

  const claimed = await claimStage(videoId, stage, ctx.staleMs);
  if (!claimed.ok) {
    if (claimed.reason === "ready") return { next: "continue", progress };
    const freshProgress = (await reloadVideoProgress(videoId)) ?? claimed.progress ?? progress;
    progress = freshProgress;
    if (freshProgress.stages[stage].status === "ready") return { next: "continue", progress };
    if (claimed.reason === "in_flight" || claimed.reason === "blocked") {
      return { next: "stop", result: { videoId, progress, skipped: claimed.reason } };
    }
    return { next: "stop", result: { videoId, progress, skipped: "missing" } };
  }
  progress = claimed.progress;
  const guard: StageGuard = {
    videoId,
    stage,
    claimedAttempt: progress.stages[stage].attempt,
  };

  try {
    if (ctx.failAt === stage) {
      throw new Error(`Injected ${stage} failure`);
    }
    const [fresh] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)).limit(1);
    if (!fresh) return { next: "stop", result: { videoId, progress, skipped: "missing" } };
    const stageStarted = Date.now();
    let stageBestAnswers = 0;
    // Every model answer in the stage is logged: kept, repaired, improved or replaced by a template.
    const { events } = await withQualityLog(async () => {
      if (bestHold) {
        stageBestAnswers = (
          await withBestScope(bestHold.userId, () => executeStage(stage, fresh, userId, guard), undefined, { voicePass: bestHold.voicePass })
        ).bestAnswers;
      } else {
        await executeStage(stage, fresh, userId, guard);
      }
    });
    progress = applyStageReady(progress, stage, new Date(), summarizeQuality(events));
    const committed = await commitStageOutcome(videoId, stage, guard.claimedAttempt, progress);
    if (committed === "stale_owner") {
      const freshProgress = (await reloadVideoProgress(videoId)) ?? progress;
      if (freshProgress.stages[stage].status === "ready") return { next: "continue", progress: freshProgress };
      return { next: "stop", result: { videoId, progress: freshProgress, skipped: "stale_owner" } };
    }
    if (committed === "missing") {
      return { next: "stop", result: { videoId, progress, skipped: "missing" } };
    }
    if (bestHold) await recordProduceBestAnswers(bestHold.id, stageBestAnswers);
    await recordProduceChoiceEventsIfCommitted(committed, stage, videoId, userId);
    const minMs = Number(process.env.TEAL_PRODUCE_STAGE_MIN_MS ?? 450);
    const wait = Number.isFinite(minMs) ? minMs - (Date.now() - stageStarted) : 0;
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return { next: "continue", progress };
  } catch (error) {
    if (error instanceof StageOwnershipLostError) {
      const freshProgress = (await reloadVideoProgress(videoId)) ?? progress;
      if (freshProgress.stages[stage].status === "ready") return { next: "continue", progress: freshProgress };
      return { next: "stop", result: { videoId, progress: freshProgress, skipped: "stale_owner" } };
    }
    const message = error instanceof Error ? error.message : "Stage failed";
    progress = applyStageFailed(progress, stage, message);
    const failed = await commitStageOutcome(videoId, stage, guard.claimedAttempt, progress);
    if (failed === "stale_owner") {
      const freshProgress = (await reloadVideoProgress(videoId)) ?? progress;
      return { next: "stop", result: { videoId, progress: freshProgress, skipped: "stale_owner" } };
    }
    await settleBest(ctx, "failed");
    return { next: "stop", result: { videoId, progress, failedStage: stage } };
  }
}

async function finishRun(ctx: ProduceRunContext, progress: ProduceProgress): Promise<ProduceRunResult> {
  if (isAllStagesReady(progress)) await settleBest(ctx, "complete");
  // Home package thumbnails: only after every stage is ready, never inside a stage.
  // No-op unless image generation is enabled; claims each slot, so a second run never pays twice.
  await renderHomePackageThumbs(ctx.videoId, ctx.userId);
  return { videoId: ctx.videoId, progress };
}

/** The stages a run covers, in order: all of them, or from `fromStage` on. */
export function produceStagesFrom(fromStage?: ProduceStage): ProduceStage[] {
  return PRODUCE_STAGES.slice(fromStage ? Math.max(0, PRODUCE_STAGES.indexOf(fromStage)) : 0);
}

/** Runs every stage in one call (after() fallback, progress resume, Retry). Inngest runs one step per stage instead. */
export async function runProducePipeline(options: ProduceRunnerOptions): Promise<ProduceRunResult> {
  const prepared = await prepareProduceRun(options);
  if ("stop" in prepared) return prepared.stop;
  let progress = prepared.progress;
  for (const stage of produceStagesFrom(options.fromStage)) {
    const outcome = await runOneStage(prepared.ctx, stage, progress);
    if (outcome.next === "stop") return outcome.result;
    progress = outcome.progress;
  }
  return finishRun(prepared.ctx, progress);
}

/**
 * One stage as its own unit of work (one Inngest step). Reloads the Video, so a retry of this step
 * only re-runs this stage; finished stages are skipped by the claim protocol.
 */
export async function runProduceStage(options: ProduceRunnerOptions & { stage: ProduceStage }): Promise<ProduceStageOutcome> {
  const prepared = await prepareProduceRun(options);
  if ("stop" in prepared) return { next: "stop", result: prepared.stop };
  return runOneStage(prepared.ctx, options.stage, prepared.progress);
}

/** After the last stage step: settle Best and render the Home package thumbnails. */
export async function finishProduceRun(options: ProduceRunnerOptions): Promise<ProduceRunResult> {
  const prepared = await prepareProduceRun(options);
  if ("stop" in prepared) return prepared.stop;
  return finishRun(prepared.ctx, prepared.progress);
}

export class StageNotRetryableError extends Error {
  constructor(stage: ProduceStage) {
    super(`Stage ${stage} is not failed or stale`);
    this.name = "StageNotRetryableError";
  }
}

/**
 * Re-queue a failed or stale stage, or Redo a starter draft (a ready stage built from a template).
 * Throws StageNotRetryableError for Teal's finished work or an in-flight stage, so a retry
 * can never re-spend finished work or race a live worker.
 */
export async function queueProduceRetry(options: {
  videoId: string;
  stage: ProduceStage;
}): Promise<ProduceProgress | null> {
  return withVideoLock(options.videoId, async (tx, video) => {
    const progress = progressFromVideo(video);
    const record = progress.stages[options.stage];
    const lockedIn = video.status === "published" || video.status === "learning";
    if (!isRedoableRecord(record) || (lockedIn && !isRetryableRecord(record))) {
      throw new StageNotRetryableError(options.stage);
    }
    const next = applyStageRetry(progress, options.stage);
    await tx
      .update(schema.videos)
      .set({
        produceProgressJson: next,
        status: nextStatus(video, next),
        updatedAt: new Date(),
      })
      .where(eq(schema.videos.id, options.videoId));
    return next;
  });
}

export async function retryProduceStage(options: {
  videoId: string;
  userId?: string;
  stage: ProduceStage;
}): Promise<ProduceRunResult> {
  const prepared = await queueProduceRetry({ videoId: options.videoId, stage: options.stage });
  if (!prepared) {
    return { videoId: options.videoId, progress: hydrateProduceProgress({}), skipped: "missing" };
  }
  return runProducePipeline({
    videoId: options.videoId,
    userId: options.userId,
    fromStage: options.stage,
  });
}

export async function readProduceProgress(videoId: string): Promise<ProduceProgress | null> {
  const db = getDb();
  const [video] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)).limit(1);
  if (!video) return null;
  return progressFromVideo(video);
}

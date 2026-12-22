import { and, desc, eq, gt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { LlmTier } from "@/lib/llm/types";
import { persistProjectVoiceIngests } from "@/lib/voice/store";
import type { VoiceIngestPayload } from "@/lib/voice/types";
import { resolveAutoTier } from "./auto-tier.ts";
import { buildVideoContract } from "@/lib/videos/package-builders";
import { isSameProducePayload, normalizeLibrarySelection, type ProducePayloadSlice } from "@/lib/videos/produce-duplicate";
import { ProduceFailedError } from "@/lib/videos/produce-failure-recovery";
import { queuedProduceProgress } from "@/lib/videos/produce-progress";
import { runProducePipeline } from "@/lib/videos/produce-runner";
import {
  lengthPreset,
  parseLengthKey,
  parseMemoryOn,
  type ContextAttachment,
  type LengthPresetKey,
  type ResearchPack,
} from "@/lib/videos/production-package";

export { loadEngineContext } from "@/lib/videos/engine-context";
export { resolveAutoTier };
export { ProduceFailedError };

export type CreateCutInput = {
  channelId?: string | null;
  userId: string;
  topic: string;
  notes?: string | null;
  sourceUrl?: string | null;
  tier?: LlmTier;
  kind?: "next" | "partial_tool";
  sourceTool?: "thumbs" | "script" | "broll" | null;
  youtubeVideoId?: string | null;
  allowCreatorFaceInBroll?: boolean;
  channelMemoryOn?: boolean;
  identityOn?: boolean;
  lengthKey?: LengthPresetKey | string;
  contextAttachments?: ContextAttachment[];
  voiceIngests?: VoiceIngestPayload[];
  libraryAttach?: NonNullable<ProducePayloadSlice["libraryAttach"]>;
  /** Research tool → full Video: the Research stage starts from this pack and keeps it. */
  seedResearch?: ResearchPack | null;
  /** Progressive: persist the Video and return before engines finish. Default sync for tools/scripts. */
  mode?: "sync" | "progressive";
  /** Runs once for a new (not reused) Video before any stage is scheduled, e.g. to hold Best credits. */
  beforeSchedule?: (videoId: string) => Promise<void>;
};

export type CreateCutResult = { videoId: string; reused?: true };

function produceIdempotencyLockKey(userId: string, topic: string, kind: string): string {
  return `produce:${userId}:${kind}:${topic}`;
}

export async function findRecentProduceDuplicate(input: {
  userId: string;
  topic: string;
  kind: "next" | "partial_tool" | "rescue";
  windowMs?: number;
}): Promise<{ id: string } | null> {
  if (input.kind === "partial_tool") return null;
  const db = getDb();
  const recentCutoff = new Date(Date.now() - (input.windowMs ?? 15_000));
  const [recent] = await db
    .select({ id: schema.videos.id })
    .from(schema.videos)
    .where(
      and(
        eq(schema.videos.userId, input.userId),
        eq(schema.videos.topicInput, input.topic),
        eq(schema.videos.kind, input.kind),
        gt(schema.videos.createdAt, recentCutoff),
      ),
    )
    .orderBy(desc(schema.videos.createdAt))
    .limit(1);
  return recent ?? null;
}

export async function createVideoProject(input: CreateCutInput): Promise<CreateCutResult> {
  const db = getDb();
  const kind = input.kind ?? "next";

  return db.transaction(async (tx) => {
    if (kind !== "partial_tool") {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${produceIdempotencyLockKey(input.userId, input.topic, kind)}))`,
      );
      const recentCutoff = new Date(Date.now() - 15_000);
      const recentRows = await tx
        .select({
          id: schema.videos.id,
          notes: schema.videos.notes,
          sourceUrl: schema.videos.sourceUrl,
          contextJson: schema.videos.contextJson,
          identityGlobal: schema.videoIdentityOverrides.global,
          librarySelectionJson: schema.videos.librarySelectionJson,
        })
        .from(schema.videos)
        .leftJoin(schema.videoIdentityOverrides, eq(schema.videoIdentityOverrides.videoId, schema.videos.id))
        .where(
          and(
            eq(schema.videos.userId, input.userId),
            eq(schema.videos.topicInput, input.topic),
            eq(schema.videos.kind, kind),
            gt(schema.videos.createdAt, recentCutoff),
          ),
        )
        .orderBy(desc(schema.videos.createdAt));
      const incomingNotes = input.notes?.trim() || null;
      const incomingSourceUrl = input.sourceUrl?.trim() || null;
      const incomingAttachments = input.contextAttachments ?? [];
      const identityMode = input.identityOn === undefined ? "inherit" : input.identityOn ? "force_on" : "force_off";
      const recent = recentRows.find((row) =>
        (row.identityGlobal ?? "inherit") === identityMode && isSameProducePayload(
          {
            libraryAttach: row.librarySelectionJson as ProducePayloadSlice["libraryAttach"],
            notes: row.notes,
            sourceUrl: row.sourceUrl,
            contextAttachments: (row.contextJson as ContextAttachment[] | null) ?? [],
          },
          {
            libraryAttach: input.libraryAttach,
            notes: incomingNotes,
            sourceUrl: incomingSourceUrl,
            contextAttachments: incomingAttachments,
          },
        ),
      );
      if (recent) {
        return { videoId: recent.id, reused: true as const };
      }
    }

    const channelMemoryOn = parseMemoryOn(input.channelMemoryOn ?? true);
    const lengthKey = parseLengthKey(input.lengthKey);
    const preset = lengthPreset(lengthKey);
    const tier = resolveAutoTier(input.tier);
    const notes = input.notes?.trim() || null;
    const sourceUrl = input.sourceUrl?.trim() || null;
    const contextAttachments = input.contextAttachments ?? [];
    const contract = buildVideoContract({
      topic: input.topic,
      notes,
      format: preset.format,
      durationHint: preset.label,
      targetWordCount: preset.words,
      channelMemoryOn,
    });
    const progress = queuedProduceProgress();

    const [video] = await tx
      .insert(schema.videos)
      .values({
        userId: input.userId,
        channelId: input.channelId ?? null,
        kind,
        status: "producing",
        topicInput: input.topic,
        notes,
        sourceUrl,
        generationTier: tier,
        channelMemoryOn,
        targetLengthKey: lengthKey,
        targetWordCount: preset.words,
        contractJson: contract,
        researchJson: input.seedResearch ?? null,
        editPlanJson: null,
        kitJson: null,
        contextJson: contextAttachments.length > 0 ? contextAttachments : null,
        librarySelectionJson: normalizeLibrarySelection(input.libraryAttach),
        produceProgressJson: progress,
        youtubeVideoId: input.youtubeVideoId ?? null,
        sourceTool: input.sourceTool ?? null,
      })
      .returning({ id: schema.videos.id });

    if (!video) throw new Error("Video project was not created");
    // Commit the submitted choice with the Video before any worker can claim it.
    if (input.identityOn !== undefined) {
      await tx.insert(schema.videoIdentityOverrides).values({
        videoId: video.id,
        global: input.identityOn ? "force_on" : "force_off",
      });
    }
    return { videoId: video.id };
  }).then(async (created) => {
    try {
      if (
        !created.reused &&
        input.libraryAttach &&
        (input.libraryAttach.itemIds.length > 0 || input.libraryAttach.collectionIds.length > 0)
      ) {
        const { attachLibrarySelectionToVideo } = await import("@/lib/reference-library/attach");
        await attachLibrarySelectionToVideo(getDb(), input.userId, created.videoId, input.libraryAttach);
      }
      if (!created.reused && (input.voiceIngests?.length ?? 0) > 0) {
        await persistProjectVoiceIngests({
          userId: input.userId,
          channelId: input.channelId ?? null,
          videoId: created.videoId,
          ingests: input.voiceIngests ?? [],
        });
      }
      return created;
    } catch (error) {
      throw new ProduceFailedError(
        created.videoId,
        error instanceof Error ? error.message : "Voice evidence could not be stored",
      );
    }
  });
}

/**
 * Create a Video production pack.
 * - mode: "progressive" (Home Produce) inserts the row and schedules background stages.
 * - mode: "sync" (default, tools/scripts) runs the same stages and returns when cut_ready.
 */
export async function createCompleteCut(input: CreateCutInput): Promise<CreateCutResult> {
  const created = await createVideoProject(input);
  if (created.reused) {
    return created;
  }

  const progressive = (input.mode ?? "sync") === "progressive" && (input.kind ?? "next") === "next";
  try {
    await input.beforeSchedule?.(created.videoId);
    if (progressive) {
      const { scheduleProducePipeline } = await import("@/lib/videos/produce-schedule");
      scheduleProducePipeline(created.videoId, input.userId, undefined, { immediate: true });
      return created;
    }

    const ran = await runProducePipeline({ videoId: created.videoId, userId: input.userId });
    if (ran.failedStage) {
      throw new ProduceFailedError(
        created.videoId,
        `Produce failed at ${ran.failedStage}: ${ran.progress.stages[ran.failedStage].error ?? "unknown"}`,
      );
    }
    return created;
  } catch (error) {
    if (error instanceof ProduceFailedError) throw error;
    throw new ProduceFailedError(
      created.videoId,
      error instanceof Error ? error.message : "Produce failed",
    );
  }
}

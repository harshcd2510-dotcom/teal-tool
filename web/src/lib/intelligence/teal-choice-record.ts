import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "../db/index.ts";
import { hasRecommendChooseLoop, type InterventionStageRow } from "./learning.ts";
import {
  type TealChoiceEventDraft,
  type TealChoiceEventRecord,
  type TealChoiceEventType,
  type TealChoiceSink,
  type TealChoiceTenant,
  listTealChoiceEventsForChannel,
  prepareTealChoiceEvent,
  recordTealChoiceEvents,
} from "./teal-choice-events.ts";
import { type OwnedOutcomeJoin, sanitizeOwnedOutcomeJoin } from "./teal-choice-reads.ts";
import { safeErrorDetail } from "../log/safe-error.ts";

type Insertable = {
  insert: ReturnType<typeof getDb>["insert"];
  select: ReturnType<typeof getDb>["select"];
};

function asRecord(row: typeof schema.tealChoiceEvents.$inferSelect): TealChoiceEventRecord {
  return {
    id: row.id,
    schemaVersion: row.schemaVersion,
    type: row.type,
    occurredAt: row.occurredAt,
    userId: row.userId,
    channelId: row.channelId,
    videoId: row.videoId,
    artifactKind: row.artifactKind,
    artifactId: row.artifactId,
    optionId: row.optionId,
    proposalEventId: row.proposalEventId,
    parentEventId: row.parentEventId,
    interventionId: row.interventionId,
    idempotencyKey: row.idempotencyKey,
    provenanceJson: (row.provenanceJson ?? {}) as TealChoiceEventRecord["provenanceJson"],
    payloadJson: (row.payloadJson ?? {}) as Record<string, unknown>,
    createdAt: row.createdAt,
  };
}

export function postgresChoiceSink(db: Insertable = getDb()): TealChoiceSink {
  return {
    async insert(row) {
      const inserted = await db
        .insert(schema.tealChoiceEvents)
        .values({
          id: row.id,
          schemaVersion: row.schemaVersion,
          type: row.type,
          occurredAt: row.occurredAt,
          userId: row.userId,
          channelId: row.channelId,
          videoId: row.videoId,
          artifactKind: row.artifactKind,
          artifactId: row.artifactId,
          optionId: row.optionId,
          proposalEventId: row.proposalEventId,
          parentEventId: row.parentEventId,
          interventionId: row.interventionId,
          idempotencyKey: row.idempotencyKey,
          provenanceJson: row.provenanceJson,
          payloadJson: row.payloadJson,
          createdAt: row.createdAt,
        })
        .onConflictDoNothing({
          target: [schema.tealChoiceEvents.channelId, schema.tealChoiceEvents.idempotencyKey],
        })
        .returning({ id: schema.tealChoiceEvents.id });
      return inserted.length === 0 ? "duplicate" : "inserted";
    },
    async list(query) {
      if (!query.channelId) throw new Error("channelId required");
      const filters = [eq(schema.tealChoiceEvents.channelId, query.channelId)];
      if (query.userId) filters.push(eq(schema.tealChoiceEvents.userId, query.userId));
      if (query.videoId) filters.push(eq(schema.tealChoiceEvents.videoId, query.videoId));
      const rows = await db
        .select()
        .from(schema.tealChoiceEvents)
        .where(and(...filters))
        .orderBy(desc(schema.tealChoiceEvents.occurredAt));
      return rows.map(asRecord);
    },
  };
}

export async function resolveChoiceTenantFromVideo(
  videoId: string,
  db: Insertable = getDb(),
): Promise<(TealChoiceTenant & { videoId: string; selectedPackageId: string | null }) | null> {
  const [video] = await db
    .select({
      id: schema.videos.id,
      channelId: schema.videos.channelId,
      selectedPackageId: schema.videos.selectedPackageId,
    })
    .from(schema.videos)
    .where(eq(schema.videos.id, videoId))
    .limit(1);
  if (!video?.channelId) return null;
  const [channel] = await db
    .select({ id: schema.channels.id, userId: schema.channels.userId })
    .from(schema.channels)
    .where(eq(schema.channels.id, video.channelId))
    .limit(1);
  if (!channel) return null;
  return {
    userId: channel.userId,
    channelId: channel.id,
    videoId: video.id,
    selectedPackageId: video.selectedPackageId,
  };
}

export async function persistTealChoiceEvents(
  drafts: TealChoiceEventDraft[],
  tenant: TealChoiceTenant,
  db: Insertable = getDb(),
) {
  return recordTealChoiceEvents(drafts, tenant, postgresChoiceSink(db));
}

/** Instrumentation must not fail Produce / Ask / Rescue (CE13). */
export async function persistTealChoiceEventsQuietly(
  drafts: TealChoiceEventDraft[],
  tenant: TealChoiceTenant | null | undefined,
  db?: Insertable,
) {
  if (!tenant || drafts.length === 0) return [];
  try {
    return await persistTealChoiceEvents(drafts, tenant, db ?? getDb());
  } catch (error) {
    console.error("TEAL choice event write failed", safeErrorDetail(error));
    return [];
  }
}

export async function persistVideoChoiceEventsQuietly(
  videoId: string,
  drafts: TealChoiceEventDraft[],
  db?: Insertable,
) {
  try {
    const tenant = await resolveChoiceTenantFromVideo(videoId, db ?? getDb());
    return persistTealChoiceEventsQuietly(drafts, tenant, db);
  } catch (error) {
    console.error("TEAL choice event write failed", safeErrorDetail(error));
    return [];
  }
}

export function prepareOrSkip(draft: TealChoiceEventDraft, tenant: TealChoiceTenant) {
  return prepareTealChoiceEvent(draft, tenant);
}

export async function findLatestChoiceEvent(
  input: {
    channelId: string;
    videoId?: string;
    types: TealChoiceEventType[];
    artifactId?: string;
  },
  db: Insertable = getDb(),
): Promise<TealChoiceEventRecord | null> {
  try {
    const filters = [
      eq(schema.tealChoiceEvents.channelId, input.channelId),
      inArray(schema.tealChoiceEvents.type, input.types),
    ];
    if (input.videoId) filters.push(eq(schema.tealChoiceEvents.videoId, input.videoId));
    if (input.artifactId) filters.push(eq(schema.tealChoiceEvents.artifactId, input.artifactId));
    const [row] = await db
      .select()
      .from(schema.tealChoiceEvents)
      .where(and(...filters))
      .orderBy(desc(schema.tealChoiceEvents.occurredAt))
      .limit(1);
    return row ? asRecord(row) : null;
  } catch (error) {
    console.error("TEAL choice event lookup failed", safeErrorDetail(error));
    return null;
  }
}

export async function loadOwnedOutcomeJoins(
  channelId: string,
  videoIds: string[],
  db: Insertable = getDb(),
): Promise<OwnedOutcomeJoin[]> {
  if (!channelId || videoIds.length === 0) return [];
  const uniqueVideoIds = [...new Set(videoIds.filter(Boolean))];
  const lessonRows = await db
    .select({
      videoId: schema.lessons.videoId,
      applied: schema.lessons.applied,
    })
    .from(schema.lessons)
    .where(and(eq(schema.lessons.channelId, channelId), inArray(schema.lessons.videoId, uniqueVideoIds)));
  const interventionRows = await db
    .select({
      videoId: schema.interventions.videoId,
      stage: schema.interventions.stage,
      actor: schema.interventions.actor,
    })
    .from(schema.interventions)
    .where(inArray(schema.interventions.videoId, uniqueVideoIds));

  const applied = new Set(
    lessonRows
      .filter((row) => row.applied === true && typeof row.videoId === "string")
      .map((row) => row.videoId as string),
  );
  const stagesByVideo = new Map<string, InterventionStageRow[]>();
  for (const row of interventionRows) {
    const list = stagesByVideo.get(row.videoId) ?? [];
    list.push({ stage: row.stage, actor: row.actor });
    stagesByVideo.set(row.videoId, list);
  }
  return uniqueVideoIds
    .map((videoId) =>
      sanitizeOwnedOutcomeJoin({
        videoId,
        appliedLesson: applied.has(videoId),
        recommendChoose: hasRecommendChooseLoop(stagesByVideo.get(videoId) ?? []),
      }),
    )
    .filter((row): row is OwnedOutcomeJoin => row != null);
}

/** Per-channel Produce reads. Failures log and return empty (CE13 spirit). Memory OFF skips the load. */
export async function loadChannelChoiceLoopFromDb(
  channelId: string,
  memoryOn: boolean,
  db: Insertable = getDb(),
): Promise<{ events: TealChoiceEventRecord[]; outcomes: OwnedOutcomeJoin[] }> {
  if (!memoryOn || !channelId) return { events: [], outcomes: [] };
  try {
    const events = await listTealChoiceEventsForChannel(postgresChoiceSink(db), channelId);
    const videoIds = [...new Set(events.map((event) => event.videoId).filter((id): id is string => Boolean(id)))];
    const outcomes = await loadOwnedOutcomeJoins(channelId, videoIds, db);
    return { events, outcomes };
  } catch (error) {
    console.error("TEAL choice-loop read failed", safeErrorDetail(error));
    return { events: [], outcomes: [] };
  }
}

export { listTealChoiceEventsForChannel };

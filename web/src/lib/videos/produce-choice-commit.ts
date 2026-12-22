import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  choiceIdempotencyKey,
  eventForHookGenerated,
  eventsForPackageCut,
} from "@/lib/intelligence/teal-choice-events";
import { persistTealChoiceEventsQuietly } from "@/lib/intelligence/teal-choice-record";
import type { ProduceStage } from "./produce-progress.ts";
import type { ContextAttachment } from "./production-package.ts";

export type StageCommitResult = "committed" | "stale_owner" | "missing";
export type ProduceChoiceRecordKind = "packages" | "hook";

/**
 * Thumbnail records package generation/selection.
 * Script records only the hook, linked to the persisted package proposal.
 * Calling eventsForPackageCut again on script would mint a new package UUID,
 * drop it on idempotency conflict, and leave hook.proposalEventId dangling.
 */
export function produceChoiceRecordKind(
  committed: StageCommitResult,
  stage: ProduceStage,
): ProduceChoiceRecordKind | null {
  if (committed !== "committed") return null;
  if (stage === "thumbnail") return "packages";
  if (stage === "script") return "hook";
  return null;
}

export function shouldRecordProduceChoiceEvents(
  committed: StageCommitResult,
  stage: ProduceStage,
): boolean {
  return produceChoiceRecordKind(committed, stage) != null;
}

function mapPackages(
  packages: Array<{
    id: string;
    slot: string;
    title: string;
    job: string;
    recommended: boolean;
    chosen: boolean;
  }>,
) {
  return packages.map((item) => ({
    id: item.id,
    slot: item.slot,
    title: item.title,
    job: item.job,
    recommended: item.recommended,
    chosen: item.chosen,
  }));
}

export async function recordProduceChoiceEventsIfCommitted(
  committed: StageCommitResult,
  stage: ProduceStage,
  videoId: string,
  userId: string,
): Promise<void> {
  const kind = produceChoiceRecordKind(committed, stage);
  if (!kind) return;

  const db = getDb();
  const [video] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)).limit(1);
  if (!video?.channelId) return;

  const tenant = { userId, channelId: video.channelId };
  const contextAttachments = (video.contextJson as ContextAttachment[] | null) ?? [];
  const referenceInput = {
    sourceUrl: video.sourceUrl,
    contextAttachments: contextAttachments.map((item) => ({ filename: item.filename, kind: item.kind })),
  };

  if (kind === "packages") {
    const packages = await db.select().from(schema.packages).where(eq(schema.packages.videoId, videoId));
    await persistTealChoiceEventsQuietly(
      eventsForPackageCut({
        videoId: video.id,
        packages: mapPackages(packages),
        hook: null,
        ...referenceInput,
      }),
      tenant,
    );
    return;
  }

  const hook =
    (
      await db
        .select({ id: schema.sections.id, title: schema.sections.title })
        .from(schema.sections)
        .where(eq(schema.sections.videoId, videoId))
        .orderBy(asc(schema.sections.idx))
        .limit(1)
    )[0] ?? null;
  if (!hook) return;

  const [proposal] = await db
    .select({ id: schema.tealChoiceEvents.id })
    .from(schema.tealChoiceEvents)
    .where(
      and(
        eq(schema.tealChoiceEvents.channelId, video.channelId),
        eq(schema.tealChoiceEvents.idempotencyKey, choiceIdempotencyKey(["video", video.id, "packages", "generated"])),
      ),
    )
    .limit(1);

  if (proposal) {
    await persistTealChoiceEventsQuietly(
      [eventForHookGenerated({ videoId: video.id, hook, proposalEventId: proposal.id })],
      tenant,
    );
    return;
  }

  const packages = await db.select().from(schema.packages).where(eq(schema.packages.videoId, videoId));
  await persistTealChoiceEventsQuietly(
    eventsForPackageCut({
      videoId: video.id,
      packages: mapPackages(packages),
      hook,
      ...referenceInput,
    }),
    tenant,
  );
}

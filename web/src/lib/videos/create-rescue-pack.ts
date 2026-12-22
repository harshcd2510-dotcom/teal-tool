import { and, desc, eq, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { loadEngineContext } from "@/lib/videos/create-cut";
import { packageEngine, thumbnailEngine } from "@/lib/engines";
import type { LlmTier } from "@/lib/llm/types";
import {
  createRescuePackCore,
  type RescuePackRepository,
} from "@/lib/videos/rescue-pack-core";
import { eventsForRescuePackages } from "@/lib/intelligence/teal-choice-events";
import { persistTealChoiceEventsQuietly } from "@/lib/intelligence/teal-choice-record";

/**
 * A claimed Rescue row with no packages is "being generated". After this long it is treated as a
 * crashed attempt and the next click may take it over (generation normally takes well under a minute).
 */
export const RESCUE_CLAIM_LEASE_MS = 10 * 60_000;

function rescueSourceIs(channelId: string, youtubeVideoId: string) {
  return and(
    eq(schema.videos.channelId, channelId),
    eq(schema.videos.kind, "rescue"),
    eq(schema.videos.youtubeVideoId, youtubeVideoId),
  );
}

type Db = ReturnType<typeof getDb>;

function hasNoPackages() {
  return sql`not exists (select 1 from ${schema.packages} where ${schema.packages.videoId} = ${schema.videos.id})`;
}

export function rescueRepository(db: Db = getDb()): RescuePackRepository {
  return {
    async findExisting(channelId, youtubeVideoId) {
      const [row] = await db
        .select({ id: schema.videos.id })
        .from(schema.videos)
        .where(
          and(
            rescueSourceIs(channelId, youtubeVideoId),
            sql`exists (select 1 from ${schema.packages} where ${schema.packages.videoId} = ${schema.videos.id})`,
          ),
        )
        .orderBy(desc(schema.videos.createdAt))
        .limit(1);
      return row ?? null;
    },

    async findSource(channelId, youtubeVideoId) {
      const [row] = await db
        .select({ title: schema.youtubeVideos.title })
        .from(schema.youtubeVideos)
        .where(
          and(
            eq(schema.youtubeVideos.channelId, channelId),
            eq(schema.youtubeVideos.youtubeVideoId, youtubeVideoId),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async claim(input) {
      // Two tries: the other claim may be released (deleted) between our conflict and our read.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const claimedAt = new Date();
        const [inserted] = await db
          .insert(schema.videos)
          .values({
            userId: input.userId,
            channelId: input.channelId,
            kind: "rescue",
            status: "cut_ready",
            topicInput: input.topicInput,
            generationTier: input.tier,
            youtubeVideoId: input.youtubeVideoId,
            updatedAt: claimedAt,
          })
          .onConflictDoNothing({
            target: [schema.videos.channelId, schema.videos.youtubeVideoId],
            where: sql`${schema.videos.kind} = 'rescue'`,
          })
          .returning({ id: schema.videos.id });
        if (inserted) return { status: "claimed", videoId: inserted.id, claimedAt };

        const [row] = await db
          .select({ id: schema.videos.id })
          .from(schema.videos)
          .where(rescueSourceIs(input.channelId, input.youtubeVideoId))
          .limit(1);
        if (!row) continue;

        // An empty row past its lease is a crashed attempt: take it over atomically (one winner).
        const [takenOver] = await db
          .update(schema.videos)
          .set({ updatedAt: claimedAt })
          .where(
            and(
              eq(schema.videos.id, row.id),
              lt(schema.videos.updatedAt, new Date(claimedAt.getTime() - RESCUE_CLAIM_LEASE_MS)),
              hasNoPackages(),
            ),
          )
          .returning({ id: schema.videos.id });
        if (takenOver) return { status: "claimed", videoId: takenOver.id, claimedAt };
        return { status: "exists", videoId: row.id };
      }
      throw new Error("Rescue claim could not be resolved");
    },

    async complete(videoId, fill) {
      await db.transaction(async (tx) => {
        const [video] = await tx
          .select({ id: schema.videos.id })
          .from(schema.videos)
          .where(eq(schema.videos.id, videoId))
          .for("update")
          .limit(1);
        if (!video) throw new Error("Rescue Video was not created");
        const [already] = await tx
          .select({ id: schema.packages.id })
          .from(schema.packages)
          .where(eq(schema.packages.videoId, videoId))
          .limit(1);
        if (already) return;

        const thumbsBySlot = new Map(
          fill.thumbnails.map((thumbnail) => [thumbnail.slot, thumbnail]),
        );
        await tx.insert(schema.packages).values(
          fill.packages.map((item) => ({
            videoId,
            slot: item.slot,
            title: item.title,
            thumbSpecJson: thumbsBySlot.get(item.slot) ?? null,
            job: item.job,
            why: item.why,
            recommended: item.recommended,
            chosen: false,
          })),
        );
        await tx.insert(schema.interventions).values(
          fill.interventions.map((intervention) => ({
            videoId,
            ...intervention,
          })),
        );
        await tx.update(schema.videos).set({ updatedAt: new Date() }).where(eq(schema.videos.id, videoId));
      });
    },

    async release(videoId, claimedAt) {
      // Only the empty placeholder this attempt still owns; never a filled or taken-over Rescue.
      await db
        .delete(schema.videos)
        .where(and(eq(schema.videos.id, videoId), eq(schema.videos.updatedAt, claimedAt), hasNoPackages()));
    },
  };
}

export async function createRescuePack(input: {
  channelId: string;
  userId: string;
  youtubeVideoId: string;
  tier?: LlmTier;
}) {
  const result = await createRescuePackCore(input, {
    repository: rescueRepository(),
    loadEngineContext,
    packageEngine,
    thumbnailEngine,
  });
  if (!result || result.reused) return result;
  const db = getDb();
  const rows = await db.select().from(schema.packages).where(eq(schema.packages.videoId, result.videoId));
  await persistTealChoiceEventsQuietly(
    eventsForRescuePackages({
      videoId: result.videoId,
      youtubeVideoId: input.youtubeVideoId,
      packages: rows.map((item) => ({
        id: item.id,
        slot: item.slot,
        title: item.title,
        job: item.job,
        recommended: item.recommended,
        chosen: item.chosen,
      })),
    }),
    { userId: input.userId, channelId: input.channelId },
  );
  return result;
}

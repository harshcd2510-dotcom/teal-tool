import { and, eq } from "drizzle-orm";
import { syncMatchedVideoOutcomes } from "@/lib/brain/video-outcomes";
import { getDb, schema } from "@/lib/db";
import { parseYoutubeVideoId } from "@/lib/videos/desk-input";
import { applyChosenTitleToKit } from "@/lib/videos/package-builders";
import type { KitPack } from "@/lib/videos/production-package";
import { eventForPackageChoice, eventForPackageUsed } from "@/lib/intelligence/teal-choice-events";
import {
  findLatestChoiceEvent,
  persistVideoChoiceEventsQuietly,
} from "@/lib/intelligence/teal-choice-record";

export async function linkPublishedVideo(videoId: string, youtubeVideoId: string) {
  const parsedId = parseYoutubeVideoId(youtubeVideoId);
  if (!parsedId) return null;

  const db = getDb();
  const [video] = await db.select().from(schema.videos).where(eq(schema.videos.id, videoId)).limit(1);
  if (!video) return null;

  if (video.youtubeVideoId !== parsedId) {
    await db.transaction(async (tx) => {
      await tx
        .update(schema.videos)
        .set({
          youtubeVideoId: parsedId,
          status: "learning",
          updatedAt: new Date(),
        })
        .where(eq(schema.videos.id, videoId));
      await tx.insert(schema.interventions).values({
        videoId,
        stage: "published",
        block: "publish",
        actor: "user",
        afterJson: { youtubeVideoId: parsedId },
      });
    });
    await persistVideoChoiceEventsQuietly(videoId, [
      eventForPackageUsed({
        videoId,
        packageId: video.selectedPackageId,
        youtubeVideoId: parsedId,
      }),
    ]);
  }

  if (video.channelId) {
    await syncMatchedVideoOutcomes(video.channelId, videoId);
  }
  return video.channelId;
}

/** Recommend → choose. If the Video is already matched, judge the outcome. */
export async function recordPackageChoice(videoId: string, packageId: string) {
  const db = getDb();
  const [pkg] = await db
    .select()
    .from(schema.packages)
    .where(and(eq(schema.packages.id, packageId), eq(schema.packages.videoId, videoId)))
    .limit(1);
  if (!pkg) return null;

  await db.transaction(async (tx) => {
    await tx.update(schema.packages).set({ chosen: false }).where(eq(schema.packages.videoId, videoId));
    await tx.update(schema.packages).set({ chosen: true }).where(eq(schema.packages.id, pkg.id));
    const [video] = await tx
      .select({ kitJson: schema.videos.kitJson })
      .from(schema.videos)
      .where(eq(schema.videos.id, videoId))
      .limit(1);
    const kit = video?.kitJson && typeof video.kitJson === "object" && !Array.isArray(video.kitJson)
      ? applyChosenTitleToKit(video.kitJson as KitPack, pkg.title)
      : null;
    await tx
      .update(schema.videos)
      .set({
        selectedPackageId: pkg.id,
        ...(kit ? { kitJson: kit } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.videos.id, videoId));
    await tx.insert(schema.interventions).values({
      videoId,
      stage: "chose",
      block: "package",
      actor: "user",
      afterJson: { packageId: pkg.id, title: pkg.title, job: pkg.job },
    });
  });

  const [video] = await db
    .select({
      channelId: schema.videos.channelId,
      youtubeVideoId: schema.videos.youtubeVideoId,
    })
    .from(schema.videos)
    .where(eq(schema.videos.id, videoId))
    .limit(1);
  const proposal = video?.channelId
    ? await findLatestChoiceEvent({
        channelId: video.channelId,
        videoId,
        types: ["option_shown", "artifact_generated"],
        artifactId: pkg.id,
      })
    : null;
  await persistVideoChoiceEventsQuietly(videoId, [
    eventForPackageChoice({
      videoId,
      pkg: {
        id: pkg.id,
        slot: pkg.slot,
        title: pkg.title,
        job: pkg.job,
        recommended: pkg.recommended,
        chosen: true,
      },
      proposalEventId: proposal?.id ?? null,
    }),
  ]);
  if (video?.youtubeVideoId && video.channelId) {
    await syncMatchedVideoOutcomes(video.channelId, videoId);
  }
  return pkg;
}

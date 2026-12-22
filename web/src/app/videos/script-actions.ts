"use server";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { choiceTenantForOwned, getOwnedVideo } from "@/lib/videos/access";
import { recalculateScriptPacing } from "@/lib/videos/script-pacing";
import { chaptersFromSections } from "@/lib/videos/publish";
import {
  hydrateProduceProgress,
  stageReadyForAsk,
} from "@/lib/videos/produce-progress";
import type { EditPlan, KitPack } from "@/lib/videos/production-package";
import { eventForManualEdit } from "@/lib/intelligence/teal-choice-events";
import { persistTealChoiceEventsQuietly } from "@/lib/intelligence/teal-choice-record";
import { meteredAction } from "@/lib/metering/session";
export type ScriptSaveState = { error?: string; ok?: boolean };
export async function saveScriptSection(...args: Parameters<typeof saveScriptSectionImpl>): ReturnType<typeof saveScriptSectionImpl> {
  return meteredAction(() => saveScriptSectionImpl(...args), (error) => ({ error }));
}

async function saveScriptSectionImpl(
  _previous: ScriptSaveState | null,
  data: FormData,
): Promise<ScriptSaveState> {
  const videoId = String(data.get("videoId") ?? ""),
    sectionId = String(data.get("sectionId") ?? "");
  const field = String(data.get("field") ?? "");
  if (field !== "fullScript" && field !== "talkingPoints")
    return { error: "Choose a Script field." };
  const text = String(data.get("text") ?? "").trim(),
    original = String(data.get("original") ?? "");
  if (!text || text.length > 50000)
    return { error: "Add spoken content, up to 50,000 characters." };
  const session = await auth();
  if (!session?.user?.id) return { error: "Sign in before saving." };
  const owned = await getOwnedVideo(session.user.id, videoId);
  if (!owned || owned.video.kind === "rescue")
    return { error: "Video not found." };
  const progress = hydrateProduceProgress({
    produceProgressJson: owned.video.produceProgressJson,
    status: owned.video.status,
    researchJson: owned.video.researchJson,
    kitJson: owned.video.kitJson,
  });
  if (!stageReadyForAsk(progress, "script"))
    return { error: "Wait for Script to finish building." };
  try {
    const result = await getDb().transaction(async (tx) => {
      // Serialize this editor's saves and check the submitted version before mutation.
      const [video] = await tx
        .select()
        .from(schema.videos)
        .where(eq(schema.videos.id, videoId))
        .for("update");
      const sections = await tx
        .select()
        .from(schema.sections)
        .where(eq(schema.sections.videoId, videoId))
        .for("update");
      const section = sections.find((x) => x.id === sectionId);
      if (!section) return { error: "Section not found." };
      if (section.locked)
        return { error: "Unlock this section before editing." };
      if (section[field] !== original)
        return {
          error:
            "This section changed in another tab or with Teal. Your draft is kept. Reload before saving again.",
        };
      const paced = recalculateScriptPacing(
        sections.map((x) => (x.id === sectionId ? { ...x, [field]: text } : x)),
      );
      for (const row of paced)
        await tx
          .update(schema.sections)
          .set({
            [field]: row[field],
            estS: row.estS,
            startLabel: row.startLabel,
          })
          .where(
            and(
              eq(schema.sections.id, row.id),
              eq(schema.sections.videoId, videoId),
            ),
          );
      const sync = data.get("syncTiming") === "on";
      const edit = video.editPlanJson as EditPlan | null,
        kit = video.kitJson as KitPack | null;
      await tx
        .update(schema.videos)
        .set({
          updatedAt: new Date(),
          ...(sync && edit?.rows
            ? {
                editPlanJson: {
                  ...edit,
                  rows: edit.rows.map((row, i) => ({
                    ...row,
                    timeLabel: paced[i]?.startLabel ?? row.timeLabel,
                  })),
                },
              }
            : {}),
          ...(sync && kit
            ? { kitJson: { ...kit, chapters: chaptersFromSections(paced) } }
            : {}),
        })
        .where(eq(schema.videos.id, videoId));
      await tx
        .insert(schema.interventions)
        .values({
          videoId,
          stage: "changed",
          block: section.idx === 0 ? "hook" : "section",
          actor: "user",
          beforeJson: { sectionId, [field]: original },
          afterJson: { sectionId, [field]: text, syncTiming: sync },
        });
      return { ok: true };
    });
    if (result.ok) {
      await persistTealChoiceEventsQuietly(
        [
          eventForManualEdit({
            videoId,
            block: "section",
            artifactId: sectionId,
            before: { [field]: original },
            after: { [field]: text },
          }),
        ],
        choiceTenantForOwned(owned, session.user.id),
      );
      revalidatePath(`/videos/${videoId}`);
      revalidatePath(`/videos/${videoId}/film`);
    }
    return result;
  } catch {
    return {
      error: "Couldn’t save this section. Your draft is kept. Try again.",
    };
  }
}

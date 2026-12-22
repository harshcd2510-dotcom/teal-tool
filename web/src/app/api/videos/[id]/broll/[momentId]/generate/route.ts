import { eq, and } from "drizzle-orm";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import {
  clipGenerationBlockedMessage,
  renderClipShot,
  selectedClipRenderer,
} from "@/lib/renderers/clip";
import { deleteObject, isOrphanUploadKey, r2Configured } from "@/lib/r2";
import { choiceTenantForOwned, getOwnedVideo } from "@/lib/videos/access";
import { eventForManualEdit } from "@/lib/intelligence/teal-choice-events";
import { persistTealChoiceEventsQuietly } from "@/lib/intelligence/teal-choice-record";
import { safeErrorDetail } from "@/lib/log/safe-error";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string; momentId: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id, momentId } = await context.params;
  const owned = await getOwnedVideo(session.user.id, id);
  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const db = getDb();
  const [moment] = await db
    .select()
    .from(schema.brollMoments)
    .where(and(eq(schema.brollMoments.id, momentId), eq(schema.brollMoments.videoId, id)))
    .limit(1);
  if (!moment) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (moment.kind !== "generate") {
    return NextResponse.json({ error: "This moment is filmed, not generated" }, { status: 400 });
  }

  const rendered = await renderClipShot(moment.clipSpecJson ?? moment, selectedClipRenderer());
  const blocked = clipGenerationBlockedMessage(rendered);
  if (blocked || rendered.status !== "ready") {
    return NextResponse.json(
      {
        error: blocked ?? "Clip generation is not enabled. Shot spec is stored; no provider spend.",
        deferred: true,
      },
      { status: 409 },
    );
  }

  try {
    const [updated] = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.brollMoments)
        .set({
          status: "ready",
          clipR2Key: rendered.r2Key,
        })
        .where(eq(schema.brollMoments.id, momentId))
        .returning();
      await tx.insert(schema.interventions).values({
        videoId: id,
        stage: "changed",
        block: "broll",
        actor: "user",
        afterJson: { momentId, status: rendered.status, renderer: rendered.renderer },
      });
      return [row];
    });
    await persistTealChoiceEventsQuietly(
      [
        eventForManualEdit({
          videoId: id,
          block: "broll",
          artifactId: momentId,
          after: { status: rendered.status },
        }),
      ],
      choiceTenantForOwned(owned, session.user.id),
    );
    return NextResponse.json({ moment: updated });
  } catch (error) {
    console.error("POST broll generate failed", safeErrorDetail(error));
    if (rendered.r2Key && r2Configured() && isOrphanUploadKey(rendered.r2Key, moment.clipR2Key)) {
      try {
        await deleteObject(rendered.r2Key);
      } catch (cleanupError) {
        console.error("Failed to delete orphan generated clip", safeErrorDetail(cleanupError));
      }
    }
    return NextResponse.json({ error: "Could not save clip" }, { status: 500 });
  }
}

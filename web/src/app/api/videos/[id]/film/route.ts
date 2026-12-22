import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getDb, schema } from "@/lib/db";
import { getOwnedVideo } from "@/lib/videos/access";
import { hydrateProduceProgress, isAllStagesReady } from "@/lib/videos/produce-progress";
import { meteredAction } from "@/lib/metering/session";
import { noPlanResponse } from "@/lib/metering/no-plan";

export async function POST(...args: Parameters<typeof POSTImpl>): ReturnType<typeof POSTImpl> {
  return meteredAction(() => POSTImpl(...args), noPlanResponse);
}

async function POSTImpl(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const owned = await getOwnedVideo(session.user.id, id);
  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (owned.video.kind === "rescue") {
    return NextResponse.json({ error: "Rescue packs have no Film mode" }, { status: 409 });
  }
  const progress = hydrateProduceProgress({
    produceProgressJson: owned.video.produceProgressJson,
    status: owned.video.status,
    researchJson: owned.video.researchJson,
    kitJson: owned.video.kitJson,
  });
  if (!isAllStagesReady(progress)) {
    return NextResponse.json({ error: "Pack is still building" }, { status: 409 });
  }

  // Same rule as the openFilmMode action: only a pre-film video moves to "filming";
  // a published or learning video keeps its status.
  const [video] = await getDb()
    .update(schema.videos)
    .set({ status: "filming", updatedAt: new Date() })
    .where(and(eq(schema.videos.id, id), inArray(schema.videos.status, ["cut_ready", "producing"])))
    .returning({ status: schema.videos.status });
  return NextResponse.json({ ok: true, status: video?.status ?? owned.video.status });
}

import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getOwnedVideo } from "@/lib/videos/access";
import {
  hydrateProduceProgress,
  isProduceStage,
  needsProduceResume,
  producePublicView,
  retryableStage,
} from "@/lib/videos/produce-progress";
import { parseJsonBody } from "@/lib/http/parse-json-body";
import { queueProduceRetry, StageNotRetryableError } from "@/lib/videos/produce-runner";
import { produceBlockedMessage } from "@/lib/metering/produce-gate";
import { scheduleProducePipeline } from "@/lib/videos/produce-schedule";

function progressPayload(owned: NonNullable<Awaited<ReturnType<typeof getOwnedVideo>>>) {
  const progress = hydrateProduceProgress({
    produceProgressJson: owned.video.produceProgressJson,
    status: owned.video.status,
    researchJson: owned.video.researchJson,
    kitJson: owned.video.kitJson,
  });
  return {
    videoId: owned.video.id,
    status: owned.video.status,
    ...producePublicView(progress),
  };
}

export async function GET(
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
  const progress = hydrateProduceProgress({
    produceProgressJson: owned.video.produceProgressJson,
    status: owned.video.status,
    researchJson: owned.video.researchJson,
    kitJson: owned.video.kitJson,
  });
  // A used-up usage pool waits: no auto-resume until it resets.
  if (needsProduceResume(progress, owned.video.status) && !(await produceBlockedMessage(session.user.id))) {
    const fromStage = retryableStage(progress) ?? undefined;
    scheduleProducePipeline(id, session.user.id, fromStage);
  }
  return NextResponse.json(progressPayload(owned));
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const owned = await getOwnedVideo(session.user.id, id);
  if (!owned) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // An empty or invalid body means "continue".
  const parsedBody = await parseJsonBody(request);
  const body =
    parsedBody.ok && parsedBody.body && typeof parsedBody.body === "object"
      ? (parsedBody.body as { action?: unknown; stage?: unknown })
      : {};

  const action = body.action ?? "continue";
  const blocked = await produceBlockedMessage(session.user.id);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 429 });
  if (action === "retry") {
    const stage = typeof body.stage === "string" && isProduceStage(body.stage) ? body.stage : null;
    if (!stage) {
      return NextResponse.json({ error: "Need a stage to retry." }, { status: 400 });
    }
    try {
      await queueProduceRetry({ videoId: id, stage });
    } catch (error) {
      if (error instanceof StageNotRetryableError) {
        return NextResponse.json({ error: "That stage isn’t stuck — nothing to retry." }, { status: 409 });
      }
      throw error;
    }
    scheduleProducePipeline(id, session.user.id, stage, { immediate: true });
  } else {
    scheduleProducePipeline(id, session.user.id, undefined, { immediate: true });
  }

  const fresh = await getOwnedVideo(session.user.id, id);
  if (!fresh) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(progressPayload(fresh));
}

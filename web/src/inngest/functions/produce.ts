import { inngest } from "@/inngest/client";
import { getOwnedVideo } from "@/lib/videos/access";
import { isProduceStage } from "@/lib/videos/produce-progress";
import { runMetered } from "@/lib/metering/context";
import { finishProduceRun, produceStagesFrom, runProduceStage } from "@/lib/videos/produce-runner";

/** Max simultaneous Produce runs for one creator. */
export const PRODUCE_PER_CREATOR_LIMIT = 3;

export const videoProduceRun = inngest.createFunction(
  {
    id: "video-produce-run",
    concurrency: [
      { key: "event.data.videoId", limit: 1 },
      { key: "event.data.userId", limit: PRODUCE_PER_CREATOR_LIMIT },
    ],
    triggers: [{ event: "video/produce.run" }],
  },
  async ({ event, step }) => {
    const videoId = String(event.data.videoId ?? "");
    const userId = String(event.data.userId ?? "");
    const fromRaw = event.data.fromStage;
    const fromStage = typeof fromRaw === "string" && isProduceStage(fromRaw) ? fromRaw : undefined;
    if (!videoId || !userId) return { skipped: "bad_event" };
    const owned = await getOwnedVideo(userId, videoId);
    if (!owned) return { skipped: "forbidden" };

    // One step per stage: each stage gets its own request (and time limit), and a retry re-runs
    // only the stage that crashed. Ready stages are skipped inside runProduceStage.
    for (const stage of produceStagesFrom(fromStage)) {
      const outcome = await step.run(`stage-${stage}`, () =>
        runMetered(userId, () => runProduceStage({ videoId, userId, stage })),
      );
      if (outcome.next === "stop") return outcome.result;
    }
    return step.run("finish", () => runMetered(userId, () => finishProduceRun({ videoId, userId })));
  },
);

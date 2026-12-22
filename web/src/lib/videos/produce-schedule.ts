import { after } from "next/server";
import { inngest } from "@/inngest/client";
import { runMetered } from "@/lib/metering/context";
import { runProducePipeline } from "@/lib/videos/produce-runner";
import type { ProduceStage } from "@/lib/videos/produce-progress";
import { safeErrorDetail } from "@/lib/log/safe-error";

const resumeCooldownUntil = new Map<string, number>();
const RESUME_COOLDOWN_MS = 15_000;

export type ScheduleProduceOptions = {
  /** Bypass poll-resume cooldown (initial create, explicit retry/continue). */
  immediate?: boolean;
};

export async function enqueueProduceRun(
  videoId: string,
  userId: string,
  fromStage?: ProduceStage,
) {
  try {
    await inngest.send({
      name: "video/produce.run",
      data: { videoId, userId, fromStage: fromStage ?? null },
    });
  } catch (error) {
    console.error("Failed to enqueue produce run", safeErrorDetail(error));
  }
}

/**
 * Durable Inngest job plus request-scoped after() fallback.
 * Both call the same runner; stage claim makes double-start safe.
 */
export function scheduleProducePipeline(
  videoId: string,
  userId: string,
  fromStage?: ProduceStage,
  options?: ScheduleProduceOptions,
) {
  const scheduleKey = `${videoId}:${fromStage ?? "all"}`;
  if (!options?.immediate) {
    const now = Date.now();
    const until = resumeCooldownUntil.get(scheduleKey) ?? 0;
    if (now < until) return;
    // Drop expired keys so a long-running server doesn't keep one entry per video forever.
    for (const [key, expires] of resumeCooldownUntil) {
      if (expires <= now) resumeCooldownUntil.delete(key);
    }
    resumeCooldownUntil.set(scheduleKey, now + RESUME_COOLDOWN_MS);
  }

  void enqueueProduceRun(videoId, userId, fromStage);
  // Metered to the creator: this in-process run usually wins the stage claim over Inngest.
  const run = () =>
    runMetered(userId, () => runProducePipeline({ videoId, userId, fromStage })).catch((error) => {
      console.error("Produce pipeline failed", safeErrorDetail(error));
    });
  try {
    after(run);
  } catch {
    void run();
  }
}

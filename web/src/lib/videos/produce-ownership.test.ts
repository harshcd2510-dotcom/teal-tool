import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  allReadyProduceProgress,
  applyStageClaim,
  applyStageFailed,
  applyStageReady,
  queuedProduceProgress,
} from "@/lib/videos/produce-progress";
import type { ResearchPack } from "@/lib/videos/production-package";
import { queueProduceRetry, runProducePipeline, runProduceStage, StageNotRetryableError } from "@/lib/videos/produce-runner";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;

before(async () => {
  process.env.TEAL_PRODUCE_STAGE_MIN_MS = "0";
  ({ fixtures, cleanup } = await seedTestFixtures());
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("Produce pipeline refuses a video the caller does not own", async () => {
  const result = await runProducePipeline({
    videoId: fixtures.videoA.id,
    userId: fixtures.userB.id,
  });
  assert.equal(result.skipped, "forbidden");
  assert.equal(result.videoId, fixtures.videoA.id);
});

test("Produce pipeline skips a missing video", async () => {
  const result = await runProducePipeline({
    videoId: "missing-produce-video",
    userId: fixtures.userA.id,
  });
  assert.equal(result.skipped, "missing");
});

async function setVideo(videoId: string, patch: Partial<typeof schema.videos.$inferInsert>) {
  await getDb().update(schema.videos).set(patch).where(eq(schema.videos.id, videoId));
}

async function readVideo(videoId: string) {
  const [row] = await getDb().select().from(schema.videos).where(eq(schema.videos.id, videoId)).limit(1);
  return row!;
}

test("Retry refuses a ready stage so a published video is not re-produced", async () => {
  const before = await readVideo(fixtures.videoA.id);
  try {
    await setVideo(fixtures.videoA.id, { status: "published", produceProgressJson: allReadyProduceProgress("run-r") });
    await assert.rejects(
      () => queueProduceRetry({ videoId: fixtures.videoA.id, stage: "kit" }),
      StageNotRetryableError,
    );
    const after = await readVideo(fixtures.videoA.id);
    assert.equal(after.status, "published");
  } finally {
    await setVideo(fixtures.videoA.id, { status: before.status, produceProgressJson: before.produceProgressJson });
  }
});

test("Retry refuses a stage another worker is still building", async () => {
  const before = await readVideo(fixtures.videoA.id);
  try {
    const building = applyStageClaim(allReadyProduceProgress("run-b"), "kit");
    await setVideo(fixtures.videoA.id, { status: "producing", produceProgressJson: building });
    await assert.rejects(
      () => queueProduceRetry({ videoId: fixtures.videoA.id, stage: "kit" }),
      StageNotRetryableError,
    );
  } finally {
    await setVideo(fixtures.videoA.id, { status: before.status, produceProgressJson: before.produceProgressJson });
  }
});

test("Retry re-queues a failed stage", async () => {
  const before = await readVideo(fixtures.videoA.id);
  try {
    const failed = applyStageFailed(applyStageClaim(allReadyProduceProgress("run-f"), "kit"), "kit", "boom");
    await setVideo(fixtures.videoA.id, { status: "producing", produceProgressJson: failed });
    const next = await queueProduceRetry({ videoId: fixtures.videoA.id, stage: "kit" });
    assert.equal(next?.stages.kit.status, "queued");
  } finally {
    await setVideo(fixtures.videoA.id, { status: before.status, produceProgressJson: before.produceProgressJson });
  }
});

test("Redo re-queues a starter draft, but not once the video is published", async () => {
  const before = await readVideo(fixtures.videoA.id);
  try {
    const starter = applyStageReady(applyStageClaim(allReadyProduceProgress("run-t"), "kit"), "kit", new Date(), {
      source: "template",
      fixes: 0,
      notes: ["kit: template"],
    });
    await setVideo(fixtures.videoA.id, { status: "cut_ready", produceProgressJson: starter });
    const next = await queueProduceRetry({ videoId: fixtures.videoA.id, stage: "kit" });
    assert.equal(next?.stages.kit.status, "queued");
    assert.equal(next?.stages.script.status, "ready");

    await setVideo(fixtures.videoA.id, { status: "published", produceProgressJson: starter });
    await assert.rejects(
      () => queueProduceRetry({ videoId: fixtures.videoA.id, stage: "kit" }),
      StageNotRetryableError,
    );
  } finally {
    await setVideo(fixtures.videoA.id, { status: before.status, produceProgressJson: before.produceProgressJson });
  }
});

test("runProduceStage skips a ready stage without claiming it (a step retry never re-runs finished work)", async () => {
  const before = await readVideo(fixtures.videoA.id);
  try {
    const ready = allReadyProduceProgress("run-s1");
    await setVideo(fixtures.videoA.id, { produceProgressJson: ready });
    const outcome = await runProduceStage({ videoId: fixtures.videoA.id, userId: fixtures.userA.id, stage: "script" });
    assert.equal(outcome.next, "continue");
    const after = await readVideo(fixtures.videoA.id);
    assert.deepEqual(after.produceProgressJson, ready);
  } finally {
    await setVideo(fixtures.videoA.id, { status: before.status, produceProgressJson: before.produceProgressJson });
  }
});

test("runProduceStage runs only the requested stage", async () => {
  const before = await readVideo(fixtures.videoA.id);
  try {
    const failedKit = applyStageFailed(applyStageClaim(allReadyProduceProgress("run-s2"), "kit"), "kit", "boom");
    await setVideo(fixtures.videoA.id, { produceProgressJson: failedKit });
    await queueProduceRetry({ videoId: fixtures.videoA.id, stage: "kit" });
    const outcome = await runProduceStage({ videoId: fixtures.videoA.id, userId: fixtures.userA.id, stage: "kit" });
    assert.equal(outcome.next, "continue");
    if (outcome.next !== "continue") return;
    assert.equal(outcome.progress.stages.kit.status, "ready");
    const after = await readVideo(fixtures.videoA.id);
    const stages = (after.produceProgressJson as typeof failedKit).stages;
    assert.equal(stages.kit.status, "ready");
    for (const stage of ["research", "thumbnail", "script", "edit"] as const) {
      assert.deepEqual(stages[stage], failedKit.stages[stage], stage);
    }
  } finally {
    await setVideo(fixtures.videoA.id, { status: before.status, produceProgressJson: before.produceProgressJson });
  }
});

test("runProduceStage stops the run when its stage fails", async () => {
  const before = await readVideo(fixtures.videoA.id);
  try {
    const failedKit = applyStageFailed(applyStageClaim(allReadyProduceProgress("run-s3"), "kit"), "kit", "boom");
    await setVideo(fixtures.videoA.id, { produceProgressJson: failedKit });
    await queueProduceRetry({ videoId: fixtures.videoA.id, stage: "kit" });
    const outcome = await runProduceStage({
      videoId: fixtures.videoA.id,
      userId: fixtures.userA.id,
      stage: "kit",
      failStage: "kit",
    });
    assert.equal(outcome.next, "stop");
    if (outcome.next !== "stop") return;
    assert.equal(outcome.result.failedStage, "kit");
  } finally {
    await setVideo(fixtures.videoA.id, { status: before.status, produceProgressJson: before.produceProgressJson });
  }
});

test("A Video produced from the Research tool keeps that research in its Research stage", async () => {
  const before = await readVideo(fixtures.videoA.id);
  const seed: ResearchPack = {
    brief: { what: "Kodak", audience: "Business history fans", promise: "How Kodak buried the camera that killed it", angle: "Told through the 1975 prototype", format: "auto", length: "Auto" },
    summary: ["Kodak built the first digital camera in 1975."],
    keyPoints: ["Film paid the bills", "The prototype was shelved"],
    viewerQuestions: ["Did Kodak invent the digital camera?"],
    relatedVideos: [],
    usefulMaterial: [{ type: "Fact", content: "Steve Sasson built it in 1975", source: "Kodak's first digital moment", url: "https://example.com/sasson" }],
    ideasAndAngles: [],
    sources: [{ label: "Kodak's first digital moment", url: "https://example.com/sasson" }],
    origin: { tool: "research", sessionId: "session-1", runId: "run-1" },
  };
  try {
    await setVideo(fixtures.videoA.id, { status: "producing", researchJson: seed, produceProgressJson: queuedProduceProgress("run-seed") });
    const outcome = await runProduceStage({ videoId: fixtures.videoA.id, userId: fixtures.userA.id, stage: "research" });
    assert.equal(outcome.next, "continue");
    const after = await readVideo(fixtures.videoA.id);
    const research = after.researchJson as ResearchPack;
    assert.equal(research.brief.promise, seed.brief.promise);
    assert.deepEqual(research.keyPoints, seed.keyPoints);
    assert.deepEqual(research.usefulMaterial, seed.usefulMaterial);
    assert.deepEqual(research.origin, seed.origin);
    assert.equal((after.produceProgressJson as ReturnType<typeof queuedProduceProgress>).stages.research.status, "ready");
  } finally {
    await setVideo(fixtures.videoA.id, {
      status: before.status,
      researchJson: before.researchJson,
      contractJson: before.contractJson,
      produceProgressJson: before.produceProgressJson,
    });
  }
});

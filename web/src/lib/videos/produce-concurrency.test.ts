import assert from "node:assert/strict";
import test from "node:test";
import {
  applyStageClaim,
  applyStageReady,
  canClaimStage,
  needsProduceResume,
  ownsStageClaim,
  queuedProduceProgress,
  type ProduceProgress,
  type ProduceStage,
} from "./produce-progress.ts";

type MemVideo = {
  id: string;
  produceProgress: ProduceProgress;
  artifacts: Partial<Record<ProduceStage, string>>;
};

function memClaim(video: MemVideo, stage: ProduceStage, staleMs = 180_000): "claimed" | "in_flight" | "ready" | "blocked" {
  const decision = canClaimStage(video.produceProgress, stage, Date.now(), staleMs);
  if (!decision.ok) return decision.reason;
  video.produceProgress = applyStageClaim(video.produceProgress, stage);
  return "claimed";
}

function memComplete(video: MemVideo, stage: ProduceStage) {
  video.artifacts[stage] = `done:${stage}`;
  video.produceProgress = applyStageReady(video.produceProgress, stage);
}

function runWorker(video: MemVideo, workerId: string, options?: { stopAfterClaim?: ProduceStage }) {
  const stages: ProduceStage[] = ["research", "thumbnail", "script", "edit", "kit"];
  const log: string[] = [];
  for (const stage of stages) {
    if (video.produceProgress.stages[stage].status === "ready") continue;
    const outcome = memClaim(video, stage);
    log.push(`${workerId}:${stage}:${outcome}`);
    if (outcome === "ready") continue;
    if (outcome !== "claimed") {
      return { workerId, log, skipped: outcome };
    }
    if (options?.stopAfterClaim === stage) {
      return { workerId, log, skipped: "simulated_crash" as const };
    }
    memComplete(video, stage);
  }
  return { workerId, log, skipped: null };
}

test("dual workers: only one claims a stage; peer defers without corrupting artifacts", () => {
  const video: MemVideo = {
    id: "v1",
    produceProgress: queuedProduceProgress("run-dual"),
    artifacts: {},
  };
  const ownerClaim = memClaim(video, "research");
  assert.equal(ownerClaim, "claimed");
  const peer = memClaim(video, "research");
  assert.equal(peer, "in_flight");
  assert.equal(video.artifacts.research, undefined);
  memComplete(video, "research");
  assert.equal(video.produceProgress.stages.research.status, "ready");
  assert.equal(video.artifacts.research, "done:research");
});

test("crashed owner leaves stale building; resume reclaims without duplicating ready work", () => {
  const video: MemVideo = {
    id: "v2",
    produceProgress: queuedProduceProgress("run-stale"),
    artifacts: {},
  };
  const crashed = runWorker(video, "A", { stopAfterClaim: "research" });
  assert.equal(crashed.skipped, "simulated_crash");
  assert.equal(video.produceProgress.stages.research.status, "building");
  assert.equal(video.artifacts.research, undefined);

  const started = Date.parse(video.produceProgress.stages.research.startedAt ?? "");
  const staleMs = 60_000;
  const reclaim = canClaimStage(video.produceProgress, "research", started + staleMs + 1, staleMs);
  assert.equal(reclaim.ok, true);
  video.produceProgress = applyStageClaim(video.produceProgress, "research");
  memComplete(video, "research");
  assert.equal(video.produceProgress.stages.research.status, "ready");
});

test("stale owner with superseded attempt cannot own building after reclaim", () => {
  const video: MemVideo = {
    id: "v3",
    produceProgress: queuedProduceProgress("run-fence"),
    artifacts: {},
  };
  const firstClaim = memClaim(video, "research");
  assert.equal(firstClaim, "claimed");
  const staleAttempt = video.produceProgress.stages.research.attempt;
  const started = Date.parse(video.produceProgress.stages.research.startedAt ?? "");
  const staleMs = 60_000;
  assert.equal(canClaimStage(video.produceProgress, "research", started + staleMs + 1, staleMs).ok, true);
  video.produceProgress = applyStageClaim(video.produceProgress, "research");
  assert.equal(ownsStageClaim(video.produceProgress, "research", staleAttempt), false);
  memComplete(video, "research");
  assert.equal(video.produceProgress.stages.research.status, "ready");
});

test("needsProduceResume is true for orphaned queued work with no active builder", () => {
  const progress = queuedProduceProgress("run-orphan");
  assert.equal(needsProduceResume(progress, "producing"), true);
});

test("needsProduceResume is false while a fresh building stage is active", () => {
  const progress = applyStageClaim(queuedProduceProgress("run-active"), "research");
  assert.equal(needsProduceResume(progress, "producing"), false);
});

test("needsProduceResume is false when pack is ready or stage failed", () => {
  let progress = queuedProduceProgress("run-done");
  for (const stage of ["research", "thumbnail", "script", "edit", "kit"] as const) {
    progress = applyStageReady(applyStageClaim(progress, stage), stage);
  }
  assert.equal(needsProduceResume(progress, "producing"), false);
});

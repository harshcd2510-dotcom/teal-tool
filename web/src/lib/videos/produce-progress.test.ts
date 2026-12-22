import assert from "node:assert/strict";
import test from "node:test";
import {
  applyStageClaim,
  applyStageFailed,
  applyStageReady,
  applyStageRetry,
  canClaimStage,
  copyContainsForbiddenPercent,
  hydrateProduceProgress,
  isAllStagesReady,
  isRedoableRecord,
  isStarterDraft,
  libraryProduceCopy,
  libraryStatusForVideo,
  needsProduceResume,
  ownsStageClaim,
  producePublicView,
  queuedProduceProgress,
  retryableStage,
  stageReadyForAsk,
  STALE_BUILDING_MS,
  workspaceStageCaption,
  type ProduceProgress,
} from "./produce-progress.ts";

function snapshot(mutator: (progress: ProduceProgress) => ProduceProgress): ProduceProgress {
  return mutator(queuedProduceProgress("run-1"));
}

test("queued project starts Research queued and later stages idle", () => {
  const progress = queuedProduceProgress("run-1");
  assert.equal(progress.stages.research.status, "queued");
  assert.equal(progress.stages.thumbnail.status, "idle");
  assert.equal(progress.stages.kit.status, "idle");
  assert.equal(isAllStagesReady(progress), false);
});

test("legacy completed videos hydrate as all stages ready without re-queueing", () => {
  const progress = hydrateProduceProgress({
    produceProgressJson: null,
    status: "cut_ready",
    researchJson: { brief: { what: "topic" } },
    kitJson: { title: "Ready kit" },
  });
  assert.equal(isAllStagesReady(progress), true);
  assert.equal(libraryProduceCopy(progress), "Ready");
});

test("producing videos without JSON stay queued, not Ready", () => {
  const progress = hydrateProduceProgress({
    produceProgressJson: null,
    status: "producing",
  });
  assert.equal(progress.stages.research.status, "queued");
  assert.notEqual(libraryProduceCopy(progress), "Ready");
});

test("claim refuses ready stages and blocked dependents", () => {
  const queued = queuedProduceProgress("run-1");
  assert.equal(canClaimStage(queued, "research").ok, true);
  const blocked = canClaimStage(queued, "script");
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.reason, "blocked");
  }

  const readyResearch = applyStageReady(applyStageClaim(queued, "research"), "research");
  const readyClaim = canClaimStage(readyResearch, "research");
  assert.equal(readyClaim.ok, false);
  if (!readyClaim.ok) {
    assert.equal(readyClaim.reason, "ready");
  }
  assert.equal(canClaimStage(readyResearch, "thumbnail").ok, true);
});

test("ownsStageClaim rejects superseded attempt after reclaim", () => {
  let progress = applyStageClaim(queuedProduceProgress("run-1"), "research");
  const staleAttempt = progress.stages.research.attempt;
  progress = applyStageClaim(progress, "research");
  assert.equal(ownsStageClaim(progress, "research", staleAttempt), false);
  assert.equal(ownsStageClaim(progress, "research", progress.stages.research.attempt), true);
});

test("in-flight building cannot be claimed until stale", () => {
  const building = applyStageClaim(queuedProduceProgress("run-1"), "research");
  const now = Date.parse(building.stages.research.startedAt ?? "") || Date.now();
  const inflight = canClaimStage(building, "research", now, 180_000);
  assert.equal(inflight.ok, false);
  if (!inflight.ok) assert.equal(inflight.reason, "in_flight");

  const stale = canClaimStage(building, "research", now + 181_000, 180_000);
  assert.equal(stale.ok, true);
});

test("ready Research is kept when Script fails", () => {
  let progress = queuedProduceProgress("run-1");
  progress = applyStageReady(applyStageClaim(progress, "research"), "research");
  progress = applyStageReady(applyStageClaim(progress, "thumbnail"), "thumbnail");
  progress = applyStageFailed(applyStageClaim(progress, "script"), "script", "engine exploded");

  assert.equal(progress.stages.research.status, "ready");
  assert.equal(progress.stages.thumbnail.status, "ready");
  assert.equal(progress.stages.script.status, "failed");
  assert.equal(progress.stages.edit.status, "idle");
  assert.equal(libraryProduceCopy(progress), "Failed — Retry");
  assert.equal(retryableStage(progress), "script");
});

test("retrying Script does not destroy ready Thumbnail or Research", () => {
  let progress = queuedProduceProgress("run-1");
  progress = applyStageReady(applyStageClaim(progress, "research"), "research");
  progress = applyStageReady(applyStageClaim(progress, "thumbnail"), "thumbnail");
  progress = applyStageFailed(applyStageClaim(progress, "script"), "script", "timeout");
  const retried = applyStageRetry(progress, "script");

  assert.equal(retried.stages.research.status, "ready");
  assert.equal(retried.stages.thumbnail.status, "ready");
  assert.equal(retried.stages.script.status, "queued");
  assert.equal(retried.stages.script.error, null);
  assert.equal(retried.stages.edit.status, "idle");
});

test("library copy uses stage ordinals and never fake percentages", () => {
  let progress = snapshot((p) => applyStageClaim(p, "research"));
  assert.equal(libraryProduceCopy(progress), "Teal is researching…");
  assert.equal(copyContainsForbiddenPercent(libraryProduceCopy(progress)), false);

  progress = applyStageReady(progress, "research");
  progress = applyStageReady(applyStageClaim(progress, "thumbnail"), "thumbnail");
  progress = applyStageClaim(progress, "script");
  assert.equal(libraryProduceCopy(progress), "Teal is building Script… 3/5");
  assert.equal(copyContainsForbiddenPercent(libraryProduceCopy(progress)), false);

  progress = applyStageReady(progress, "script");
  progress = applyStageReady(applyStageClaim(progress, "edit"), "edit");
  progress = applyStageReady(applyStageClaim(progress, "kit"), "kit");
  assert.equal(libraryProduceCopy(progress), "Ready");
  assert.equal(copyContainsForbiddenPercent(libraryProduceCopy(progress)), false);
});

test("producing videos are not labeled Ready to film", () => {
  const progress = applyStageClaim(queuedProduceProgress("run-1"), "research");
  const copy = libraryStatusForVideo({
    kind: "next",
    status: "producing",
    produceProgress: progress,
  });
  assert.equal(copy, "Teal is researching…");
  assert.equal(copy.includes("Ready to film"), false);
  assert.equal(/producer/i.test(copy), false);
  assert.equal(copyContainsForbiddenPercent(copy), false);
});

test("Rescue library copy is unchanged", () => {
  assert.equal(
    libraryStatusForVideo({ kind: "rescue", status: "cut_ready" }),
    "Packaging ready",
  );
});

test("Ask is blocked on stages that are not ready", () => {
  const progress = applyStageReady(applyStageClaim(queuedProduceProgress("run-1"), "research"), "research");
  assert.equal(stageReadyForAsk(progress, "research"), true);
  assert.equal(stageReadyForAsk(progress, "script"), false);
  assert.equal(stageReadyForAsk(progress, "results"), false);
});

test("Rescue Ask is packaging-ready without Produce stage JSON", () => {
  const unfinished = queuedProduceProgress("unhydrated");
  assert.equal(isAllStagesReady(unfinished), false);
  assert.equal(stageReadyForAsk(unfinished, "rescue", "rescue"), true);
  // A posted tab=rescue on a Produce video does not bypass stage gating.
  assert.equal(stageReadyForAsk(unfinished, "rescue"), false);
  assert.equal(stageReadyForAsk(unfinished, "rescue", "standard"), false);
  assert.equal(stageReadyForAsk(unfinished, "workspace", "rescue"), true);
  assert.equal(stageReadyForAsk(unfinished, "script"), false);
  assert.equal(stageReadyForAsk(unfinished, "results"), false);

  const hydratedRescue = hydrateProduceProgress({
    produceProgressJson: null,
    status: "cut_ready",
  });
  assert.equal(isAllStagesReady(hydratedRescue), false);
  assert.equal(stageReadyForAsk(hydratedRescue, "rescue", "rescue"), true);
  assert.equal(stageReadyForAsk(hydratedRescue, "script"), false);
});

test("needsProduceResume detects stale building for poll recovery", () => {
  const building = applyStageClaim(queuedProduceProgress("run-1"), "research");
  const started = Date.parse(building.stages.research.startedAt ?? "") || Date.now();
  assert.equal(needsProduceResume(building, "producing", started + 1), false);
  assert.equal(needsProduceResume(building, "producing", started + STALE_BUILDING_MS + 1), true);
});

test("workspace captions match locked marks", () => {
  const progress = queuedProduceProgress("run-1");
  assert.equal(workspaceStageCaption(progress.stages.thumbnail), "○");
  assert.equal(workspaceStageCaption(applyStageClaim(progress, "research").stages.research), "● Teal is building…");
  assert.equal(
    workspaceStageCaption(applyStageReady(applyStageClaim(progress, "research"), "research").stages.research),
    "✓",
  );
  assert.equal(
    workspaceStageCaption(applyStageFailed(applyStageClaim(progress, "research"), "research", "nope").stages.research),
    "Failed — Retry",
  );
});

test("a template-built stage is a starter draft the creator can Redo, never auto-resumed", () => {
  const template = { source: "template" as const, fixes: 0, notes: ["research: template"] };
  const ready = applyStageReady(applyStageClaim(queuedProduceProgress("run-1"), "research"), "research", new Date(), template);
  assert.equal(isStarterDraft(ready.stages.research), true);
  assert.equal(isRedoableRecord(ready.stages.research), true);
  assert.equal(retryableStage(ready), null);
  assert.equal(producePublicView(ready).stages.research.starter, true);

  const teal = applyStageReady(applyStageClaim(queuedProduceProgress("run-1"), "research"), "research", new Date(), {
    source: "teal",
    fixes: 1,
    notes: [],
  });
  assert.equal(isStarterDraft(teal.stages.research), false);
  assert.equal(isRedoableRecord(teal.stages.research), false);
  assert.equal(producePublicView(teal).stages.research.starter, false);

  const redo = applyStageRetry(ready, "research");
  assert.equal(redo.stages.research.status, "queued");
  assert.equal(redo.stages.research.quality, undefined);
});

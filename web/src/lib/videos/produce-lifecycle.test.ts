import assert from "node:assert/strict";
import test from "node:test";
import {
  applyStageClaim,
  applyStageFailed,
  applyStageReady,
  applyStageRetry,
  canClaimStage,
  hydrateProduceProgress,
  isAllStagesReady,
  libraryProduceCopy,
  queuedProduceProgress,
  type ProduceProgress,
  type ProduceStage,
} from "./produce-progress.ts";

type MemVideo = {
  id: string;
  channelId: string;
  topicInput: string;
  status: "producing" | "cut_ready";
  createdAt: number;
  produceProgress: ProduceProgress;
  research: string | null;
  packages: string[];
  sections: string[];
  edit: string | null;
  kit: string | null;
};

const WINDOW_MS = 15_000;

function createProject(
  store: MemVideo[],
  input: { channelId: string; topic: string },
): { videoId: string; reused?: true } {
  const recent = store.find(
    (row) =>
      row.channelId === input.channelId &&
      row.topicInput === input.topic &&
      Date.now() - row.createdAt < WINDOW_MS,
  );
  if (recent) return { videoId: recent.id, reused: true };
  const video: MemVideo = {
    id: crypto.randomUUID(),
    channelId: input.channelId,
    topicInput: input.topic,
    status: "producing",
    createdAt: Date.now(),
    produceProgress: queuedProduceProgress(),
    research: null,
    packages: [],
    sections: [],
    edit: null,
    kit: null,
  };
  store.push(video);
  return { videoId: video.id };
}

const ARTIFACT: Record<ProduceStage, (video: MemVideo) => void> = {
  research: (video) => {
    video.research = `research:${video.topicInput}`;
  },
  thumbnail: (video) => {
    video.packages = ["a", "b", "c"];
  },
  script: (video) => {
    video.sections = ["hook", "body"];
  },
  edit: (video) => {
    video.edit = "edit-plan";
  },
  kit: (video) => {
    video.kit = "kit-deck";
    video.status = "cut_ready";
  },
};

function runPipeline(
  video: MemVideo,
  options?: { failStage?: ProduceStage; fromStage?: ProduceStage },
): ProduceProgress {
  const stages: ProduceStage[] = ["research", "thumbnail", "script", "edit", "kit"];
  const start = options?.fromStage ? stages.indexOf(options.fromStage) : 0;
  for (const stage of stages.slice(Math.max(0, start))) {
    if (video.produceProgress.stages[stage].status === "ready") continue;
    const decision = canClaimStage(video.produceProgress, stage);
    if (!decision.ok) break;
    video.produceProgress = applyStageClaim(video.produceProgress, stage);
    try {
      if (options?.failStage === stage) throw new Error(`Injected ${stage} failure`);
      ARTIFACT[stage](video);
      video.produceProgress = applyStageReady(video.produceProgress, stage);
    } catch (error) {
      video.produceProgress = applyStageFailed(
        video.produceProgress,
        stage,
        error instanceof Error ? error.message : "failed",
      );
      break;
    }
  }
  if (isAllStagesReady(video.produceProgress)) video.status = "cut_ready";
  return video.produceProgress;
}

test("create persists a producing project before any stage artifacts exist", () => {
  const store: MemVideo[] = [];
  const created = createProject(store, { channelId: "ch-1", topic: "Why vectors" });
  const video = store.find((row) => row.id === created.videoId)!;
  assert.equal(video.status, "producing");
  assert.equal(video.research, null);
  assert.deepEqual(video.packages, []);
  assert.equal(libraryProduceCopy(video.produceProgress), "Teal is researching…");
});

test("rapid double create reuses one project", () => {
  const store: MemVideo[] = [];
  const first = createProject(store, { channelId: "ch-1", topic: "Same topic" });
  const second = createProject(store, { channelId: "ch-1", topic: "Same topic" });
  assert.equal(second.videoId, first.videoId);
  assert.equal(second.reused, true);
  assert.equal(store.length, 1);
});

test("different topics create independent concurrent projects", () => {
  const store: MemVideo[] = [];
  const a = createProject(store, { channelId: "ch-1", topic: "Topic A" });
  const b = createProject(store, { channelId: "ch-1", topic: "Topic B" });
  assert.notEqual(a.videoId, b.videoId);
  const videoA = store.find((row) => row.id === a.videoId)!;
  const videoB = store.find((row) => row.id === b.videoId)!;
  runPipeline(videoA);
  videoB.produceProgress = applyStageClaim(videoB.produceProgress, "research");
  assert.equal(isAllStagesReady(videoA.produceProgress), true);
  assert.equal(videoA.status, "cut_ready");
  assert.equal(videoB.status, "producing");
  assert.equal(libraryProduceCopy(videoB.produceProgress), "Teal is researching…");
  assert.equal(videoA.research?.includes("Topic A"), true);
  assert.equal(videoB.research, null);
});

test("script failure keeps research and thumbnail artifacts for reopen", () => {
  const store: MemVideo[] = [];
  const created = createProject(store, { channelId: "ch-1", topic: "Isolation" });
  const video = store.find((row) => row.id === created.videoId)!;
  runPipeline(video, { failStage: "script" });

  const reopened = hydrateProduceProgress({
    produceProgressJson: video.produceProgress,
    status: video.status,
    researchJson: video.research,
    kitJson: video.kit,
  });
  assert.equal(reopened.stages.research.status, "ready");
  assert.equal(reopened.stages.thumbnail.status, "ready");
  assert.equal(reopened.stages.script.status, "failed");
  assert.ok(video.research);
  assert.equal(video.packages.length, 3);
  assert.deepEqual(video.sections, []);
  assert.equal(video.kit, null);
  assert.equal(libraryProduceCopy(reopened), "Failed — Retry");
});

test("retrying script does not wipe completed thumbnail work", () => {
  const store: MemVideo[] = [];
  const created = createProject(store, { channelId: "ch-1", topic: "Retry" });
  const video = store.find((row) => row.id === created.videoId)!;
  runPipeline(video, { failStage: "script" });
  const packagesAfterFail = [...video.packages];
  const researchAfterFail = video.research;
  video.produceProgress = applyStageRetry(video.produceProgress, "script");
  runPipeline(video, { fromStage: "script" });
  assert.deepEqual(video.packages, packagesAfterFail);
  assert.equal(video.research, researchAfterFail);
  assert.ok(video.sections.length > 0);
  assert.equal(video.status, "cut_ready");
  assert.equal(isAllStagesReady(video.produceProgress), true);
});

test("in-flight claim prevents a second worker from double-applying a stage", () => {
  const store: MemVideo[] = [];
  const created = createProject(store, { channelId: "ch-1", topic: "Claim" });
  const video = store.find((row) => row.id === created.videoId)!;
  video.produceProgress = applyStageClaim(video.produceProgress, "research");
  const second = canClaimStage(video.produceProgress, "research");
  assert.equal(second.ok, false);
  if (!second.ok) assert.equal(second.reason, "in_flight");
  assert.equal(video.research, null);
});

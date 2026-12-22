import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { PRODUCE_PER_CREATOR_LIMIT, videoProduceRun } from "@/inngest/functions/produce";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;

type ProduceHandler = (input: {
  event: { data: { videoId?: string; userId?: string; fromStage?: string } };
  step: { run: <T>(name: string, fn: () => Promise<T> | T) => Promise<T> };
}) => Promise<{ skipped?: string }>;

const handler = videoProduceRun["fn"] as ProduceHandler;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
});

after(async () => {
  await cleanup();
});

function stubStep(onRun: () => void) {
  return {
    run: async <T>() => {
      onRun();
      return { skipped: "test_stub" } as T;
    },
  };
}

test("videoProduceRun skips bad events before step.run", async () => {
  let ran = false;
  const result = await handler({
    event: { data: { videoId: "", userId: "" } },
    step: stubStep(() => {
      ran = true;
    }),
  });
  assert.equal(result.skipped, "bad_event");
  assert.equal(ran, false);
});

test("videoProduceRun refuses mismatched userId before step.run", async () => {
  let ran = false;
  const result = await handler({
    event: { data: { videoId: fixtures.videoA.id, userId: fixtures.userB.id } },
    step: stubStep(() => {
      ran = true;
    }),
  });
  assert.equal(result.skipped, "forbidden");
  assert.equal(ran, false);
});

function recordingStep(names: string[], stopAt?: string) {
  return {
    run: async <T>(name: string) => {
      names.push(name);
      if (name === stopAt) return { next: "stop", result: { skipped: "test_stop" } } as T;
      if (name === "finish") return { skipped: "test_finish" } as T;
      return { next: "continue" } as T;
    },
  };
}

test("videoProduceRun runs one step per stage, then finish, only for the video owner", async () => {
  const names: string[] = [];
  const result = await handler({
    event: { data: { videoId: fixtures.videoA.id, userId: fixtures.userA.id } },
    step: recordingStep(names),
  });
  assert.deepEqual(names, ["stage-research", "stage-thumbnail", "stage-script", "stage-edit", "stage-kit", "finish"]);
  assert.equal(result.skipped, "test_finish");
});

test("videoProduceRun stops at a stage that stops the run (failed, in flight)", async () => {
  const names: string[] = [];
  const result = await handler({
    event: { data: { videoId: fixtures.videoA.id, userId: fixtures.userA.id } },
    step: recordingStep(names, "stage-script"),
  });
  assert.deepEqual(names, ["stage-research", "stage-thumbnail", "stage-script"]);
  assert.equal(result.skipped, "test_stop");
});

test("videoProduceRun with fromStage starts at that stage", async () => {
  const names: string[] = [];
  await handler({
    event: { data: { videoId: fixtures.videoA.id, userId: fixtures.userA.id, fromStage: "edit" } },
    step: recordingStep(names),
  });
  assert.deepEqual(names, ["stage-edit", "stage-kit", "finish"]);
});

test("videoProduceRun concurrency is per video and per creator", () => {
  assert.deepEqual(videoProduceRun.opts.concurrency, [
    { key: "event.data.videoId", limit: 1 },
    { key: "event.data.userId", limit: PRODUCE_PER_CREATOR_LIMIT },
  ]);
});

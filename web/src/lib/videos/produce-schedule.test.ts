import assert from "node:assert/strict";
import test, { before, mock } from "node:test";
import { currentMeterUserId } from "@/lib/metering/context";

const seen: Array<string | null> = [];
let schedule: typeof import("./produce-schedule.ts").scheduleProducePipeline;

before(async () => {
  mock.module("next/server", { namedExports: { after: (fn: () => unknown) => void fn() } });
  mock.module("@/inngest/client", { namedExports: { inngest: { send: async () => undefined } } });
  mock.module("@/lib/videos/produce-runner", {
    namedExports: {
      runProducePipeline: async () => {
        seen.push(currentMeterUserId());
      },
    },
  });
  ({ scheduleProducePipeline: schedule } = await import("./produce-schedule.ts"));
});

test("the in-process Produce run is metered to the creator who started it", async () => {
  schedule("video-1", "creator-9", undefined, { immediate: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(seen, ["creator-9"]);
});

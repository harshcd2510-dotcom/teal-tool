import assert from "node:assert/strict";
import test from "node:test";
import { ProduceFailedError, recoverAfterProduceFailure } from "./produce-failure-recovery.ts";

test("existing project is kept and uploads are not discarded", () => {
  const byId = recoverAfterProduceFailure({ videoId: "vid-1", error: new Error("later failure") });
  assert.deepEqual(byId, { keepProject: true, videoId: "vid-1", discardUploads: false });

  const byError = recoverAfterProduceFailure({
    error: new ProduceFailedError("vid-2", "Produce failed at script: boom"),
  });
  assert.deepEqual(byError, { keepProject: true, videoId: "vid-2", discardUploads: false });
});

test("no project means unused uploads can be discarded", () => {
  const result = recoverAfterProduceFailure({ error: new Error("insert failed") });
  assert.deepEqual(result, { keepProject: false, discardUploads: true });
});

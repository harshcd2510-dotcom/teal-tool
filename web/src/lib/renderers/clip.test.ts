import assert from "node:assert/strict";
import test from "node:test";
import {
  CLIP_GENERATION_ENABLED,
  clipGenerationBlockedMessage,
  renderClipShot,
  selectedClipRenderer,
} from "./clip.ts";

test("renderClipShot always defers while generation is disabled", async () => {
  assert.equal(CLIP_GENERATION_ENABLED, false);
  const result = await renderClipShot({ prompt: "8s hero clip" }, "runway");
  assert.equal(result.status, "deferred");
  if (result.status === "deferred") {
    assert.match(result.reason, /not enabled/i);
    assert.equal(result.renderer, "runway");
  }
});

test("clipGenerationBlockedMessage explains deferred generation to API callers", () => {
  const deferred = {
    status: "deferred" as const,
    renderer: "runway" as const,
    reason: "Clip generation is not enabled. Shot spec is stored; no provider spend.",
  };
  assert.match(clipGenerationBlockedMessage(deferred)!, /not enabled/i);

  const ready = { status: "ready" as const, renderer: "runway" as const, r2Key: "clips/x.mp4" };
  assert.match(clipGenerationBlockedMessage(ready)!, /not enabled/i);
});

test("selectedClipRenderer falls back to runway for unknown env values", () => {
  const prev = process.env.TEAL_CLIP_RENDERER;
  try {
    process.env.TEAL_CLIP_RENDERER = "unknown-provider";
    assert.equal(selectedClipRenderer(), "runway");
    process.env.TEAL_CLIP_RENDERER = "none";
    assert.equal(selectedClipRenderer(), "none");
  } finally {
    if (prev === undefined) delete process.env.TEAL_CLIP_RENDERER;
    else process.env.TEAL_CLIP_RENDERER = prev;
  }
});

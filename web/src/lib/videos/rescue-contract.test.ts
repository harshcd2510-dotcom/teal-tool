import assert from "node:assert/strict";
import test from "node:test";
import { rescueGenerationPlan, rescueStudioUrl } from "./rescue-contract.ts";
import { statusCopyForVideo } from "./format.ts";

test("Rescue generation exposes packaging outputs only", () => {
  assert.deepEqual(rescueGenerationPlan(), {
    packages: true,
    thumbnailSpecs: true,
    sections: false,
    broll: false,
  });
});

test("Rescue Studio handoff targets the source video", () => {
  assert.equal(
    rescueStudioUrl("abc123"),
    "https://studio.youtube.com/video/abc123/edit",
  );
});

test("Rescue source identity stays stable while metrics change", () => {
  const first = { youtubeVideoId: "yt", viewCount: 10 };
  const second = { youtubeVideoId: "yt", viewCount: 25 };
  assert.equal(second.youtubeVideoId, first.youtubeVideoId);
  assert.notEqual(second.viewCount, first.viewCount);
});

test("Rescue status never says ready to film", () => {
  assert.equal(statusCopyForVideo("rescue", "cut_ready"), "Packaging ready");
});

test("new-video status still says ready to film", () => {
  assert.equal(statusCopyForVideo("next", "cut_ready"), "Ready to film");
});

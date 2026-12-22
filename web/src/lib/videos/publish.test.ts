import assert from "node:assert/strict";
import test from "node:test";
import { resolveMatchYoutubeVideoId } from "./publish.ts";

test("resolveMatchYoutubeVideoId accepts bare ids and watch URLs", () => {
  const bare = new FormData();
  bare.set("youtubeVideoId", "dQw4w9WgXcQ");
  assert.equal(resolveMatchYoutubeVideoId(bare), "dQw4w9WgXcQ");

  const url = new FormData();
  url.set("youtubeVideoId", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(resolveMatchYoutubeVideoId(url), "dQw4w9WgXcQ");
});

test("resolveMatchYoutubeVideoId rejects garbage", () => {
  const fd = new FormData();
  fd.set("youtubeVideoId", "not-a-valid-id");
  assert.equal(resolveMatchYoutubeVideoId(fd), null);
});

test("resolveMatchYoutubeVideoId prefers manual paste over catalog selection", () => {
  const fd = new FormData();
  fd.set("youtubeVideoId", "dQw4w9WgXcQ");
  fd.set("catalogYoutubeVideoId", "aaaaaaaaaaa");
  assert.equal(resolveMatchYoutubeVideoId(fd), "dQw4w9WgXcQ");
});

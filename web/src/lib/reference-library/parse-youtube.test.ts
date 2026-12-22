import assert from "node:assert/strict";
import test from "node:test";
import {
  parseYoutubeChannelId,
  parseYoutubeIdentity,
  parseYoutubeVideoId,
  resolveSaveIdentity,
} from "./parse-youtube.ts";

test("normalizes watch and short video URLs to one identity", () => {
  const a = parseYoutubeIdentity("https://youtu.be/RLVid000001");
  const b = parseYoutubeIdentity("https://www.youtube.com/watch?v=RLVid000001");
  const c = parseYoutubeIdentity("https://www.youtube.com/shorts/RLVid000001");
  assert.equal(a?.canonicalKey, "video:RLVid000001");
  assert.equal(b?.canonicalKey, a?.canonicalKey);
  assert.equal(c?.canonicalKey, a?.canonicalKey);
  assert.equal(a?.youtubeId, "RLVid000001");
  assert.equal(parseYoutubeVideoId("RLVid000001"), "RLVid000001");
});

test("parses channel UC ids and handles without inventing a UC id", () => {
  const uc = parseYoutubeIdentity("https://www.youtube.com/channel/UCRLTEST0000000000000001");
  assert.equal(uc?.entity, "channel");
  assert.equal(uc?.youtubeId, "UCRLTEST0000000000000001");
  assert.equal(uc?.canonicalKey, "channel:UCRLTEST0000000000000001");
  assert.equal(parseYoutubeChannelId("UCRLTEST0000000000000001"), "UCRLTEST0000000000000001");
  const handle = parseYoutubeIdentity("https://www.youtube.com/@Veritasium");
  assert.equal(handle?.entity, "channel");
  assert.equal(handle?.youtubeId, null);
  assert.equal(handle?.canonicalKey, "handle:veritasium");
});

test("refuses a video URL when the save kind is channel", () => {
  assert.equal(resolveSaveIdentity("channel", "https://youtu.be/RLVid000001"), null);
  assert.equal(resolveSaveIdentity("video", "https://www.youtube.com/@Veritasium"), null);
  assert.ok(resolveSaveIdentity("thumbnail", "https://youtu.be/RLVid000001"));
  assert.ok(resolveSaveIdentity("thumbnail", "https://cdn.example.com/thumb.jpg"));
  assert.equal(resolveSaveIdentity("note", null), null);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  parseYoutubeVideoId,
  normalizeDeskInput,
} from "./desk-input.ts";

test("parseYoutubeVideoId accepts bare ids and common YouTube URL shapes", () => {
  assert.equal(parseYoutubeVideoId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYoutubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYoutubeVideoId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYoutubeVideoId("https://youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYoutubeVideoId("https://youtube.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(parseYoutubeVideoId("https://youtube.com/live/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
});

test("parseYoutubeVideoId rejects malformed ids and empty input", () => {
  assert.equal(parseYoutubeVideoId(""), null);
  assert.equal(parseYoutubeVideoId("   "), null);
  assert.equal(parseYoutubeVideoId("too-short"), null);
  assert.equal(parseYoutubeVideoId("https://example.com/not-youtube"), null);
});

test("normalizeDeskInput derives topic from YouTube URL when topic is short", () => {
  const result = normalizeDeskInput({
    topic: "",
    sourceUrl: "https://youtu.be/abcdefghijk",
  });
  assert.ok(result);
  assert.match(result.topic, /YouTube reference abcdefghijk/);
  assert.equal(result.sourceUrl, "https://youtu.be/abcdefghijk");
});

test("normalizeDeskInput keeps an 11-char topic verbatim instead of treating it as a YouTube id", () => {
  const result = normalizeDeskInput({ topic: "abcdefghijk" });
  assert.ok(result);
  assert.equal(result.topic, "abcdefghijk");
  assert.equal(result.sourceUrl, "");
});

test("normalizeDeskInput copies a bare URL pasted as the idea into sourceUrl", () => {
  const result = normalizeDeskInput({
    topic: "https://youtu.be/abcdefghijk",
  });
  assert.ok(result);
  assert.equal(result.topic, "https://youtu.be/abcdefghijk");
  assert.equal(result.sourceUrl, "https://youtu.be/abcdefghijk");
});

test("normalizeDeskInput does not lift a URL mentioned inside a sentence", () => {
  const result = normalizeDeskInput({
    topic: "Why this failed https://youtu.be/abcdefghijk",
  });
  assert.ok(result);
  assert.equal(result.sourceUrl, "");
});

test("normalizeDeskInput accepts reference URLs without YouTube ids", () => {
  const result = normalizeDeskInput({
    topic: "",
    sourceUrl: "https://docs.example.com/guide",
  });
  assert.ok(result);
  assert.match(result.topic, /Reference docs\.example\.com/);
  assert.equal(result.sourceUrl, "https://docs.example.com/guide");
});

test("normalizeDeskInput rejects hostnames without a dot", () => {
  assert.equal(normalizeDeskInput({ topic: "", sourceUrl: "localhost/page" }), null);
});

test("normalizeDeskInput adds https when protocol is omitted", () => {
  const result = normalizeDeskInput({ topic: "", sourceUrl: "www.example.com/article" });
  assert.ok(result);
  assert.equal(result.sourceUrl, "https://www.example.com/article");
});

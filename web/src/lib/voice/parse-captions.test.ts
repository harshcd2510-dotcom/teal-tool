import assert from "node:assert/strict";
import test from "node:test";
import { normalizeCueText, parseCaptions } from "./parse-captions.ts";

const SRT = `1
00:00:00,000 --> 00:00:02,500
Look if you want better packaging

2
00:00:02,500 --> 00:00:06,000
Here's the thing about chess openings
`;

const VTT = `WEBVTT

00:00:00.000 --> 00:00:02.500
<i>Look</i> if you want better packaging

00:00:02.500 --> 00:00:06.000
Here's the thing about chess openings
`;

test("TV1 parses SRT cues and spoken text", () => {
  const result = parseCaptions({ filename: "talk.srt", bytes: SRT });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.parsed.format, "srt");
  assert.equal(result.parsed.cues.length, 2);
  assert.equal(result.parsed.cues[0]?.startMs, 0);
  assert.equal(result.parsed.cues[0]?.endMs, 2500);
  assert.match(result.parsed.normalizedText, /packaging/);
});

test("TV1 parses VTT, strips tags, supports short timestamps", () => {
  const result = parseCaptions({ filename: "talk.vtt", bytes: VTT });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.parsed.format, "vtt");
  assert.equal(result.parsed.cues[0]?.text.includes("<i>"), false);
  assert.match(result.parsed.cues[0]?.text ?? "", /Look/);
});

test("TV2 rejects empty, html, youtube watch pages, and extensionless dumps", () => {
  assert.equal(parseCaptions({ filename: "empty.srt", bytes: "" }).ok, false);
  assert.equal(parseCaptions({ filename: "page.srt", bytes: "<!doctype html><html>hi</html>" }).ok, false);
  const watch = parseCaptions({
    filename: "watch.srt",
    bytes: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });
  assert.equal(watch.ok, false);
  if (!watch.ok) assert.match(watch.error, /not scrape/i);
  const noExt = parseCaptions({ filename: "notes.txt", bytes: SRT });
  assert.equal(noExt.ok, false);
});

test("TV2 rejects binary-looking files", () => {
  const result = parseCaptions({ filename: "x.srt", bytes: Buffer.from([0, 1, 2, 3, 4, 5, 6, 7]) });
  assert.equal(result.ok, false);
});

test("TV2 still parses captions that mention a YouTube URL in spoken text", () => {
  const spoken = `WEBVTT

00:00:00.000 --> 00:00:03.000
I put the demo at https://www.youtube.com/watch?v=abc123 on the board.

00:00:03.000 --> 00:00:06.000
That is my video, not a scrape.
`;
  const result = parseCaptions({ filename: "talk.vtt", bytes: spoken });
  assert.equal(result.ok, true);
});

test("malformed SRT timestamp is a clean validation error (no NaN)", () => {
  const bad = `1
00:00:xx,000 --> 00:00:02,500
Look if you want better packaging

2
00:00:02,500 --> 00:00:06,000
Here's the thing about chess openings
`;
  const result = parseCaptions({ filename: "bad.srt", bytes: bad });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /malformed timestamp/i);
});

test("malformed VTT seconds > 59 is rejected", () => {
  const bad = `WEBVTT

00:00:75.000 --> 00:01:00.000
This cue has illegal seconds
`;
  const result = parseCaptions({ filename: "bad.vtt", bytes: bad });
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /malformed timestamp/i);
});

test("end before start is rejected", () => {
  const bad = `1
00:00:05,000 --> 00:00:02,000
Backwards cue
`;
  const result = parseCaptions({ filename: "back.srt", bytes: bad });
  assert.equal(result.ok, false);
});

test("empty cue text with only a bad clock still fails cleanly", () => {
  const bad = `1
99:99:99,zzz --> not-a-time
`;
  const result = parseCaptions({ filename: "junk.srt", bytes: bad });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.doesNotMatch(result.error, /NaN/);
    assert.match(result.error, /malformed timestamp|No timed captions/i);
  }
});

test("normalizeCueText strips VTT markup", () => {
  assert.equal(normalizeCueText("<c.white>Hello</c> &amp; world"), "Hello & world");
});

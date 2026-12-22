import assert from "node:assert/strict";
import test from "node:test";
import { deriveVoiceClaims, pickEngineVoiceClaims, toIntelligenceClaims } from "./derive-claims.ts";
import { parseCaptions } from "./parse-captions.ts";

const RICH = `1
00:00:00,000 --> 00:00:04,000
Look, if you want better packaging you have to say the promise in the first line?

2
00:00:04,000 --> 00:00:09,000
Here's the thing. I remember when this happened on my chess channel last winter.

3
00:00:09,000 --> 00:00:14,000
So first we cut the ramble. Second we keep the hook tight. The point is rhythm, not a forecast.

4
00:00:14,000 --> 00:00:20,000
Anyway let's talk vocabulary: packaging packaging packaging, promise, chess openings, tactic, endgame endgame endgame.
`;

const THIN = `1
00:00:00,000 --> 00:00:01,000
Hi there folks
`;

function parsed(src: string) {
  const result = parseCaptions({ filename: "mine.srt", bytes: src });
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error("expected captions to parse");
  return result.parsed;
}

test("TV3/TV10 rich transcript yields bounded claims, not a cue dump", () => {
  const drafts = deriveVoiceClaims(parsed(RICH), { filename: "mine.srt", source: "identity" });
  const keys = drafts.map((row) => row.key);
  assert.ok(keys.includes("vocabulary"));
  assert.ok(keys.includes("cadence"));
  assert.ok(keys.includes("hook"));
  assert.ok(drafts.every((row) => row.text.length <= 280));
  assert.ok(drafts.every((row) => !/00:00:00/.test(row.text)));
  assert.ok(drafts.some((row) => /not a YouTube scrape/i.test(row.text) || /owned captions/i.test(row.text)));
  const blob = drafts.map((row) => row.text).join(" ");
  assert.doesNotMatch(blob, /\+18%/);
  assert.doesNotMatch(blob, /endgame endgame endgame endgame/);
});

test("TV10 thin transcript refuses invented vocabulary", () => {
  const drafts = deriveVoiceClaims(parsed(THIN), { filename: "tiny.srt", source: "identity" });
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]?.key, "sample");
  assert.match(drafts[0]?.text ?? "", /too short/i);
});

test("toIntelligenceClaims marks identity vs video and owned provenance", () => {
  const drafts = deriveVoiceClaims(parsed(RICH), { filename: "mine.srt", source: "identity" });
  const identity = toIntelligenceClaims({ drafts, scope: "identity", channelId: "chan-a", sourceIds: ["t1"] });
  assert.ok(identity.every((claim) => claim.scope === "identity"));
  assert.ok(identity.every((claim) => claim.provenance.sourceType === "creator_transcript"));
  assert.ok(identity.every((claim) => claim.freshness === "owned_upload"));
  assert.ok(identity.every((claim) => claim.provenance.channelId == null));
  const video = toIntelligenceClaims({ drafts, scope: "video" });
  assert.ok(video.every((claim) => claim.scope === "video"));
});

test("pickEngineVoiceClaims prefers a full sample over a thin one", () => {
  const thin = deriveVoiceClaims(parsed(THIN), { filename: "a.srt", source: "identity" });
  const rich = deriveVoiceClaims(parsed(RICH), { filename: "b.srt", source: "identity" });
  const picked = pickEngineVoiceClaims([thin, rich]);
  assert.ok(picked.some((row) => row.key === "vocabulary"));
});

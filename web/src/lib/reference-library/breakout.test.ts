import assert from "node:assert/strict";
import test from "node:test";
import {
  baselinesByChannel, channelBaselines, formatOf, multipleLabel, rankBreakouts, readingFor, usualViews, type BreakoutInput,
} from "./breakout.ts";

const NOW = new Date("2026-09-29T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
let n = 0;
const v = (views: number, ageDays: number, durationS = 600, channel = "UC1"): BreakoutInput => ({
  youtubeId: `v${n++}`, channelYoutubeId: channel, viewCount: views, durationS, publishedAt: daysAgo(ageDays),
});
const eightLong = () => [100, 200, 300, 400, 500, 600, 700, 800].map((views) => v(views, 30));

test("RL32 Shorts are ≤180s; unknown duration has no format", () => {
  assert.equal(formatOf(180), "short");
  assert.equal(formatOf(181), "long");
  assert.equal(formatOf(null), null);
});

test("RL32 usual = median of ≥8 videos aged ≥7d in that format", () => {
  assert.equal(usualViews(eightLong(), "long", NOW), 450);
  assert.equal(usualViews(eightLong().slice(0, 7), "long", NOW), null);
  assert.equal(usualViews([...eightLong(), v(1_000_000, 2)], "long", NOW), 450, "young videos are excluded");
  assert.equal(usualViews(eightLong(), "short", NOW), null, "long videos never form a Shorts baseline");
});

test("RL32 multiple needs age ≥3d and ≥3×; labels round", () => {
  const base = channelBaselines(eightLong(), NOW);
  assert.deepEqual(readingFor(v(8100, 10), base, NOW), { kind: "multiple", value: 18, label: "18× usual" });
  assert.deepEqual(readingFor(v(1890, 10), base, NOW), { kind: "multiple", value: 4.2, label: "4.2× usual" });
  assert.equal(readingFor(v(1300, 10), base, NOW), null, "2.9× is not a breakout");
  assert.equal(multipleLabel(3), "3× usual");
});

test("RL32 Rising = ≤7 days old and already at 2× usual", () => {
  const base = channelBaselines(eightLong(), NOW);
  assert.deepEqual(readingFor(v(900, 2), base, NOW), { kind: "rising", label: "Rising", value: 2 });
  assert.equal(readingFor(v(500, 2), base, NOW), null, "just past usual is not news on a channel that posts often");
  assert.deepEqual(readingFor(v(5000, 5), base, NOW), { kind: "rising", label: "Rising", value: 11 }, "Rising wins inside 7 days");
});

test("RL32 no baseline, no views or no duration → no reading", () => {
  const base = channelBaselines(eightLong(), NOW);
  assert.equal(readingFor(v(99999, 10, 60), base, NOW), null, "Short with no Shorts baseline");
  assert.equal(readingFor({ ...v(9999, 10), viewCount: null }, base, NOW), null);
  assert.equal(readingFor({ ...v(9999, 10), durationS: null }, base, NOW), null);
  assert.equal(readingFor(v(9999, 10), undefined, NOW), null);
});

test("RL32 baselines are per channel; ranking is by strength (views ÷ usual), newest wins ties", () => {
  const rows = [...eightLong(), ...[1, 2, 3, 4, 5, 6, 7, 8].map((x) => v(x * 1000, 30, 600, "UC2"))];
  const map = baselinesByChannel(rows, NOW);
  assert.equal(map.get("UC1")?.long, 450);
  assert.equal(map.get("UC2")?.long, 4500);
  const make = (views: number, age: number) => { const row = v(views, age); return { ...row, reading: readingFor(row, map.get("UC1"), NOW) }; };
  const a = make(4500, 10); // 10× usual
  const b = make(9000, 5); // Rising at 20×
  const c = make(900, 1); // Rising at 2×
  const d = { ...v(10, 1), reading: null };
  const ranked = rankBreakouts([a, b, c, d]);
  assert.deepEqual(ranked.map((r) => r.youtubeId), [b.youtubeId, a.youtubeId, c.youtubeId]);
});

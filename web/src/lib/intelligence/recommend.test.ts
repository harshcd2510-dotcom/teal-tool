import assert from "node:assert/strict";
import test from "node:test";
import { buildChannelInsights } from "../insights/channel-insights.ts";
import { MIN_RESCUE_AGE_DAYS, recommendRescue, rescueEligible } from "./recommend.ts";
import type { CatalogIntelligenceRow } from "./types.ts";

const NOW = new Date("2026-09-30T12:00:00Z");
const DAY = 86_400_000;

function row(id: string, over: Partial<CatalogIntelligenceRow> = {}): CatalogIntelligenceRow {
  return {
    youtubeVideoId: id,
    title: `Video ${id}`,
    catalogKind: "regular",
    durationS: 600,
    privacyStatus: "public",
    viewCount: 10_000,
    avgViewPercentage: 40,
    publishedAt: new Date(NOW.getTime() - 60 * DAY),
    ...over,
  };
}

const peers = [row("p1"), row("p2"), row("p3"), row("p4")];

/** Strong hold, few views: the classic Rescue candidate, published `ageDays` ago. */
function candidate(ageDays: number) {
  return row("target", {
    viewCount: 200,
    avgViewPercentage: 60,
    publishedAt: new Date(NOW.getTime() - ageDays * DAY),
  });
}

test("Rescue never judges a video younger than the minimum age", () => {
  assert.equal(MIN_RESCUE_AGE_DAYS, 7);
  const young = candidate(2);
  const result = rescueEligible(young, [young, ...peers], { now: NOW });
  assert.equal(result.ok, false);
  const almost = candidate(MIN_RESCUE_AGE_DAYS - 0.5);
  assert.equal(rescueEligible(almost, [almost, ...peers], { now: NOW }).ok, false);
  assert.equal(recommendRescue([young, ...peers], 5, { now: NOW }).length, 0);
});

test("Rescue judges a video once it is old enough", () => {
  const old = candidate(MIN_RESCUE_AGE_DAYS + 1);
  assert.equal(rescueEligible(old, [old, ...peers], { now: NOW }).ok, true);
});

test("Insights 'second chance' skips a video younger than the minimum age", () => {
  const young = candidate(3);
  const insights = buildChannelInsights({
    catalog: [young, ...peers],
    reach: { browseCtr: null, searchCtr: null, sources: [] },
    lessons: [],
    now: NOW,
  });
  assert.ok(!insights.some((item) => item.id === "rescue"));
});

test("Rescue peers follow the Brain's learning visibility (no private/unlisted unless opted in)", () => {
  const target = candidate(30);
  // Only private/unlisted uploads are comparable: with public-only learning there is no peer group.
  const hidden = [
    row("h1", { privacyStatus: "private" }),
    row("h2", { privacyStatus: "unlisted" }),
    row("h3", { privacyStatus: "private" }),
  ];
  const publicOnly = rescueEligible(target, [target, ...hidden], { now: NOW });
  assert.equal(publicOnly.ok, false);
  assert.equal(publicOnly.reason, "comparable set too small");
  const optedIn = rescueEligible(target, [target, ...hidden], { now: NOW, learnFromNonPublic: true });
  assert.equal(optedIn.ok, true);
});

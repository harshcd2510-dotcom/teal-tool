import assert from "node:assert/strict";
import test from "node:test";
import { buildChannelInsights, insightsNeedMoreVideos } from "./channel-insights.ts";
import type { CatalogIntelligenceRow } from "../intelligence/types.ts";

const NOW = new Date("2026-09-29T00:00:00Z");

function row(i: number, patch: Partial<CatalogIntelligenceRow> = {}): CatalogIntelligenceRow {
  return {
    youtubeVideoId: `v${i}`,
    title: `Video ${i}`,
    catalogKind: "regular",
    durationS: 600,
    privacyStatus: "public",
    viewCount: 1000,
    avgViewPercentage: 40,
    publishedAt: new Date(NOW.getTime() - (i + 1) * 7 * 86_400_000),
    ...patch,
  };
}

const noReach = { browseCtr: null, searchCtr: null, sources: [] };

test("browse CTR far below search reads as a thumbnail problem", () => {
  const insights = buildChannelInsights({
    catalog: [],
    reach: { browseCtr: 2, searchCtr: 6, sources: [] },
    lessons: [],
    now: NOW,
  });
  const gap = insights.find((item) => item.id === "browse-gap");
  assert.ok(gap);
  assert.equal(gap.tone, "fix");
  assert.match(gap.proof[0]!, /Search clicks 3× more than Browse/);
});

test("close CTRs produce no gap insight", () => {
  const insights = buildChannelInsights({
    catalog: [],
    reach: { browseCtr: 4, searchCtr: 5, sources: [] },
    lessons: [],
    now: NOW,
  });
  assert.equal(insights.some((item) => item.id.endsWith("-gap")), false);
});

test("a standout hold names the video, not a table of numbers", () => {
  const catalog = [row(0, { avgViewPercentage: 70, title: "The one" }), ...[1, 2, 3, 4, 5].map((i) => row(i))];
  const best = buildChannelInsights({ catalog, reach: noReach, lessons: [], now: NOW }).find(
    (item) => item.id === "best-hold",
  );
  assert.ok(best);
  assert.deepEqual(best.videos, ["The one"]);
  assert.match(best.action?.kind === "link" ? best.action.href : "", /^\/tools\/ideas\?topic=/);
});

test("a quiet channel gets a cadence nudge", () => {
  const catalog = [row(6)];
  const cadence = buildChannelInsights({ catalog, reach: noReach, lessons: [], now: NOW }).find(
    (item) => item.id === "cadence",
  );
  assert.ok(cadence);
  assert.match(cadence.title, /7 weeks/);
});

test("dominant traffic source becomes a pattern", () => {
  const insights = buildChannelInsights({
    catalog: [],
    reach: {
      browseCtr: null,
      searchCtr: null,
      sources: [
        { type: "7", label: "Suggested", impressions: 8000 },
        { type: "5", label: "Search", impressions: 2000 },
      ],
    },
    lessons: [],
    now: NOW,
  });
  assert.ok(insights.find((item) => item.id === "source-suggested"));
});

test("fixes sort before wins and patterns", () => {
  const insights = buildChannelInsights({
    catalog: [],
    reach: {
      browseCtr: 1,
      searchCtr: 5,
      sources: [{ type: "3", label: "Browse", impressions: 9000 }],
    },
    lessons: [{ id: "l1", kind: "packaging", belief: "Faces help", evidenceN: 6, confidence: "medium" }],
    now: NOW,
  });
  assert.equal(insights[0]!.tone, "fix");
  assert.equal(insights.at(-1)!.tone, "pattern");
});

test("small catalogs ask for more videos", () => {
  assert.equal(insightsNeedMoreVideos([row(0), row(1)]), true);
  assert.equal(insightsNeedMoreVideos([0, 1, 2, 3, 4].map((i) => row(i))), false);
});

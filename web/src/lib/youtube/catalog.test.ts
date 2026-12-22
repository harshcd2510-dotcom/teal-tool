import assert from "node:assert/strict";
import test from "node:test";
import {
  SEARCH_SUPPLEMENT_MAX_PAGES,
  classifyYoutubeItem,
  emptyKindCounts,
  mergeKindCounts,
  newestCatalogFirst,
  normalizeVisibility,
  parseDurationS,
  videoIdsFromPlaylistPage,
  videoIdsFromSearchPage,
  type YoutubeVideoResource,
} from "./catalog.ts";

function item(partial: Partial<YoutubeVideoResource> = {}): YoutubeVideoResource {
  return { id: "yt1", ...partial };
}

test("emptyKindCounts is zero for every catalog kind", () => {
  assert.deepEqual(emptyKindCounts(), {
    regular: 0,
    short: 0,
    livestream: 0,
    replay: 0,
    scheduled: 0,
  });
});

test("mergeKindCounts sums matching kinds and starts from emptyKindCounts", () => {
  const left = emptyKindCounts();
  left.short = 2;
  left.replay = 1;
  const right = emptyKindCounts();
  right.short = 3;
  right.regular = 4;
  const merged = mergeKindCounts(left, right);
  assert.deepEqual(merged, {
    regular: 4,
    short: 5,
    livestream: 0,
    replay: 1,
    scheduled: 0,
  });
  assert.equal(left.short, 2);
  assert.equal(right.regular, 4);
});

test("parseDurationS reads PT1M5S, PT1H, and PT45S", () => {
  assert.equal(parseDurationS("PT1M5S"), 65);
  assert.equal(parseDurationS("PT1H"), 3600);
  assert.equal(parseDurationS("PT45S"), 45);
});

test("parseDurationS treats P0D and PT0S as zero", () => {
  assert.equal(parseDurationS("P0D"), 0);
  assert.equal(parseDurationS("PT0S"), 0);
});

test("parseDurationS returns null for empty or missing input", () => {
  assert.equal(parseDurationS(), null);
  assert.equal(parseDurationS(""), null);
  assert.equal(parseDurationS(undefined), null);
});

test("parseDurationS returns null for garbage without a PT prefix", () => {
  assert.equal(parseDurationS("garbage"), null);
  assert.equal(parseDurationS("1:05"), null);
});

test("parseDurationS rejects malformed durations and reads days", () => {
  assert.equal(parseDurationS("PT"), null);
  assert.equal(parseDurationS("PTXYZ"), null);
  assert.equal(parseDurationS("xPT5S"), null);
  assert.equal(parseDurationS("P1DT2H"), 93600);
  assert.equal(parseDurationS("P1D"), 86400);
});

test("normalizeVisibility keeps unlisted and private; everything else is public", () => {
  assert.equal(normalizeVisibility("unlisted"), "unlisted");
  assert.equal(normalizeVisibility("private"), "private");
  assert.equal(normalizeVisibility("public"), "public");
  assert.equal(normalizeVisibility("unknown"), "public");
  assert.equal(normalizeVisibility(""), "public");
  assert.equal(normalizeVisibility(null), "public");
  assert.equal(normalizeVisibility(undefined), "public");
});

test("classifyYoutubeItem uses liveBroadcastContent live before duration", () => {
  assert.equal(
    classifyYoutubeItem(
      item({
        snippet: { liveBroadcastContent: "live" },
        contentDetails: { duration: "PT45S" },
      }),
    ),
    "livestream",
  );
});

test("classifyYoutubeItem is livestream when a start exists, no end, and live is not none", () => {
  assert.equal(
    classifyYoutubeItem(
      item({
        snippet: { liveBroadcastContent: "live" },
        liveStreamingDetails: { actualStartTime: "2026-01-01T00:00:00Z" },
      }),
    ),
    "livestream",
  );
});

test("classifyYoutubeItem treats live none plus a start and no end as replay, not livestream", () => {
  assert.equal(
    classifyYoutubeItem(
      item({
        snippet: { liveBroadcastContent: "none" },
        liveStreamingDetails: { actualStartTime: "2026-01-01T00:00:00Z" },
      }),
    ),
    "replay",
  );
});

test("classifyYoutubeItem uses upcoming as scheduled", () => {
  assert.equal(
    classifyYoutubeItem(
      item({
        snippet: { liveBroadcastContent: "upcoming" },
        liveStreamingDetails: { scheduledStartTime: "2026-01-02T00:00:00Z" },
        contentDetails: { duration: "PT45S" },
      }),
    ),
    "scheduled",
  );
});

test("classifyYoutubeItem uses actualStartTime or actualEndTime as replay", () => {
  assert.equal(
    classifyYoutubeItem(
      item({
        liveStreamingDetails: {
          actualStartTime: "2026-01-01T00:00:00Z",
          actualEndTime: "2026-01-01T01:00:00Z",
        },
        contentDetails: { duration: "PT1H" },
      }),
    ),
    "replay",
  );
  assert.equal(
    classifyYoutubeItem(
      item({
        liveStreamingDetails: { actualEndTime: "2026-01-01T01:00:00Z" },
      }),
    ),
    "replay",
  );
});

test("classifyYoutubeItem treats 1–180s VOD as short, not a 60s cutoff", () => {
  assert.equal(classifyYoutubeItem(item({ contentDetails: { duration: "PT61S" } })), "short");
  assert.equal(classifyYoutubeItem(item({ contentDetails: { duration: "PT3M" } })), "short");
  assert.equal(classifyYoutubeItem(item({ contentDetails: { duration: "PT3M1S" } })), "regular");
});

test("classifyYoutubeItem treats missing, zero, or long duration as regular", () => {
  assert.equal(classifyYoutubeItem(item()), "regular");
  assert.equal(classifyYoutubeItem(item({ contentDetails: { duration: "P0D" } })), "regular");
  assert.equal(classifyYoutubeItem(item({ contentDetails: { duration: "PT10M" } })), "regular");
});

test("videoIdsFromPlaylistPage reads contentDetails.videoId and page info", () => {
  assert.deepEqual(
    videoIdsFromPlaylistPage({
      items: [{ contentDetails: { videoId: "a" } }, { contentDetails: {} }, {}],
      nextPageToken: "p2",
      pageInfo: { totalResults: 9 },
    }),
    { ids: ["a"], nextPageToken: "p2", reportedTotal: 9 },
  );
  assert.deepEqual(videoIdsFromPlaylistPage({}), {
    ids: [],
    nextPageToken: undefined,
    reportedTotal: 0,
  });
});

test("videoIdsFromSearchPage reads id.videoId and page info", () => {
  assert.deepEqual(
    videoIdsFromSearchPage({
      items: [{ id: { videoId: "b" } }, { id: {} }, {}],
      nextPageToken: "s2",
      pageInfo: { totalResults: 4 },
    }),
    { ids: ["b"], nextPageToken: "s2", reportedTotal: 4 },
  );
});

test("SEARCH_SUPPLEMENT_MAX_PAGES is 10", () => {
  assert.equal(SEARCH_SUPPLEMENT_MAX_PAGES, 10);
});

test("newestCatalogFirst builds publishedAt desc, youtubeVideoId asc", () => {
  const order = newestCatalogFirst();
  assert.ok(order && typeof order === "object" && "queryChunks" in order);
  assert.ok(Array.isArray(order.queryChunks));
  const names: string[] = [];
  const literals: string[] = [];
  for (const chunk of order.queryChunks) {
    if (!chunk || typeof chunk !== "object") continue;
    if ("name" in chunk && typeof chunk.name === "string") names.push(chunk.name);
    if ("value" in chunk && Array.isArray(chunk.value)) {
      for (const piece of chunk.value) {
        if (typeof piece === "string") literals.push(piece);
      }
    }
  }
  assert.deepEqual(names, ["published_at", "youtube_video_id"]);
  assert.match(literals.join(""), /desc nulls last/i);
  assert.match(literals.join(""), /\basc/i);
});

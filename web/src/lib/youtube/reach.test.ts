import assert from "node:assert/strict";
import test from "node:test";
import {
  isBrowseTrafficSource,
  isCombinedTrafficSource,
  isSearchTrafficSource,
  medianStoredCtr,
  mergeReachRows,
  parseCsv,
  parseOptionalNumber,
  parseReachCsv,
  parseReportDate,
  rollupReachBySource,
  summarizeReach,
  trafficSourceLabel,
  type ReachCsvRow,
} from "./reach.ts";

function row(partial: Partial<ReachCsvRow> & Pick<ReachCsvRow, "youtubeVideoId" | "date">): ReachCsvRow {
  return {
    impressions: 0,
    impressionsCtr: null,
    trafficSourceType: "combined",
    trafficSourceDetail: "",
    ...partial,
  };
}

test("parseCsv keeps commas inside quotes and unescapes doubled quotes", () => {
  assert.deepEqual(parseCsv('id,note\nv1,"hello, world"\n'), [
    ["id", "note"],
    ["v1", "hello, world"],
  ]);
  assert.deepEqual(parseCsv('id,note\nv1,"say ""hi"""\n'), [
    ["id", "note"],
    ["v1", 'say "hi"'],
  ]);
});

test("parseCsv accepts CRLF rows and strips a leading UTF-8 BOM", () => {
  const bomCrlf = "\uFEFFa,b\r\n1,2\r\n";
  assert.deepEqual(parseCsv(bomCrlf), [
    ["a", "b"],
    ["1", "2"],
  ]);
});

test("parseReportDate accepts YYYYMMDD and ISO prefixes, else null", () => {
  assert.equal(parseReportDate("20261003"), "2026-10-03");
  assert.equal(parseReportDate(" 2026-10-03T12:00:00Z "), "2026-10-03");
  assert.equal(parseReportDate("2026/10/03"), null);
  assert.equal(parseReportDate(""), null);
});

test("parseOptionalNumber treats empty and null as missing", () => {
  assert.equal(parseOptionalNumber(""), null);
  assert.equal(parseOptionalNumber("  NULL  "), null);
  assert.equal(parseOptionalNumber("3.9"), 3.9);
  assert.equal(parseOptionalNumber("n/a"), null);
});

test("traffic source helpers classify browse, search, combined, and labels", () => {
  assert.equal(isBrowseTrafficSource("Browse"), true);
  assert.equal(isBrowseTrafficSource("3"), true);
  assert.equal(isBrowseTrafficSource("8"), true);
  assert.equal(isBrowseTrafficSource("yt_other_page"), true);
  assert.equal(isBrowseTrafficSource("subscriber"), true);
  assert.equal(isSearchTrafficSource("YT_SEARCH"), true);
  assert.equal(isSearchTrafficSource("5"), true);
  assert.equal(isSearchTrafficSource("search"), true);
  assert.equal(isCombinedTrafficSource("combined"), true);
  assert.equal(isCombinedTrafficSource("  "), true);
  assert.equal(isCombinedTrafficSource("browse"), false);

  assert.equal(trafficSourceLabel("5"), "Search");
  assert.equal(trafficSourceLabel("search"), "Search");
  assert.equal(trafficSourceLabel("3"), "Browse");
  assert.equal(trafficSourceLabel("8"), "Browse");
  assert.equal(trafficSourceLabel(""), "Combined");
  assert.equal(trafficSourceLabel("7"), "Suggested");
  assert.equal(trafficSourceLabel("made_for_this"), "made_for_this");
  assert.equal(trafficSourceLabel("   "), "Combined");
});

test("parseReachCsv maps header aliases including spaced names", () => {
  const csv = [
    "Day,Video ID,Thumbnail Impressions,CTR,trafficSourceType,trafficSourceDetail",
    "20261001,abc123,1000,4.2,5,how to edit",
  ].join("\n");
  assert.deepEqual(parseReachCsv(csv), [
    {
      youtubeVideoId: "abc123",
      date: "2026-10-01",
      impressions: 1000,
      impressionsCtr: 4.2,
      trafficSourceType: "5",
      trafficSourceDetail: "how to edit",
    },
  ]);
});

test("parseReachCsv uses the other alias set and defaults a missing source column", () => {
  const csv = [
    "date,video,video_thumbnail_impressions,video_thumbnail_impressions_ctr",
    "2026-10-02,vid9,250,0.04",
  ].join("\n");
  assert.deepEqual(parseReachCsv(csv), [
    {
      youtubeVideoId: "vid9",
      date: "2026-10-02",
      impressions: 250,
      impressionsCtr: 0.04,
      trafficSourceType: "combined",
      trafficSourceDetail: "",
    },
  ]);
  assert.deepEqual(parseReachCsv(csv, { defaultTrafficSourceType: "browse" })[0]?.trafficSourceType, "browse");
});

test("parseReachCsv leaves empty CTR null, skips bad rows, and returns [] without date/video headers", () => {
  const csv = [
    "date,video_id,impressions,impressions_ctr,traffic_source_type,traffic_source_detail",
    "2026-10-03,keep-me,10,,browse,NULL",
    "not-a-date,skip-me,10,1,browse,x",
    "2026-10-03,,10,1,browse,x",
  ].join("\n");
  assert.deepEqual(parseReachCsv(csv), [
    {
      youtubeVideoId: "keep-me",
      date: "2026-10-03",
      impressions: 10,
      impressionsCtr: null,
      trafficSourceType: "browse",
      trafficSourceDetail: "",
    },
  ]);
  assert.deepEqual(parseReachCsv("impressions,ctr\n1,2\n"), []);
  assert.deepEqual(parseReachCsv("date,video_id\n"), []);
});

test("mergeReachRows sums duplicate video/date/source rows and impression-weights CTR", () => {
  const merged = mergeReachRows([
    row({
      youtubeVideoId: "v1",
      date: "2026-10-01",
      impressions: 100,
      impressionsCtr: 4,
      trafficSourceType: "browse",
      trafficSourceDetail: "home",
    }),
    row({
      youtubeVideoId: "v1",
      date: "2026-10-01",
      impressions: 200,
      impressionsCtr: 6,
      trafficSourceType: "browse",
      trafficSourceDetail: "home",
    }),
    row({
      youtubeVideoId: "v1",
      date: "2026-10-01",
      impressions: 50,
      impressionsCtr: 5,
      trafficSourceType: "search",
      trafficSourceDetail: "home",
    }),
  ]);
  const browse = merged.find((item) => item.trafficSourceType === "browse");
  const search = merged.find((item) => item.trafficSourceType === "search");
  assert.equal(merged.length, 2);
  assert.equal(browse?.impressions, 300);
  assert.equal(browse?.impressionsCtr, ((0.04 * 100 + 0.06 * 200) / 300) * 100);
  assert.equal(search?.impressions, 50);
  assert.equal(search?.impressionsCtr, 5);
});

test("mergeReachRows keeps a single row's CTR as stored and null when every duplicate lacks CTR", () => {
  const single = mergeReachRows([
    row({ youtubeVideoId: "v1", date: "2026-10-01", impressions: 10, impressionsCtr: 0.04 }),
  ]);
  assert.equal(single[0]?.impressionsCtr, 0.04);

  const bothNull = mergeReachRows([
    row({ youtubeVideoId: "v1", date: "2026-10-01", impressions: 10, impressionsCtr: null }),
    row({ youtubeVideoId: "v1", date: "2026-10-01", impressions: 5, impressionsCtr: null }),
  ]);
  assert.equal(bothNull[0]?.impressions, 15);
  assert.equal(bothNull[0]?.impressionsCtr, null);
});

test("rollupReachBySource groups, drops zero-impression types, and sorts by impressions", () => {
  const rollup = rollupReachBySource([
    { trafficSourceType: "browse", impressions: 100, impressionsCtr: 4 },
    { trafficSourceType: "browse", impressions: 100, impressionsCtr: 6 },
    { trafficSourceType: "search", impressions: 50, impressionsCtr: 5 },
    { trafficSourceType: "suggested", impressions: 0, impressionsCtr: 9 },
    { trafficSourceType: "", impressions: 20, impressionsCtr: null },
  ]);
  assert.deepEqual(
    rollup.map((item) => item.type),
    ["browse", "search", "combined"],
  );
  assert.equal(rollup[0]?.impressions, 200);
  assert.equal(rollup[0]?.label, "Browse");
  assert.equal(rollup[0]?.ctr, 5);
  assert.equal(rollup[1]?.label, "Search");
  assert.equal(rollup[2]?.label, "Combined");
  assert.equal(rollup[2]?.ctr, null);
});

test("summarizeReach splits browse and search CTR from the same row set", () => {
  const summary = summarizeReach([
    { trafficSourceType: "browse", impressions: 1000, impressionsCtr: 4 },
    { trafficSourceType: "yt_search", impressions: 1000, impressionsCtr: 6 },
    { trafficSourceType: "suggested", impressions: 500, impressionsCtr: 2 },
  ]);
  assert.equal(summary.impressions, 2500);
  assert.equal(summary.browseCtr, 4);
  assert.equal(summary.searchCtr, 6);
  assert.equal(summary.sources[0]?.type, "browse");
});

test("medianStoredCtr ignores nulls and averages the two middle values on even counts", () => {
  assert.equal(medianStoredCtr([]), null);
  assert.equal(medianStoredCtr([{ impressionsCtr: null }]), null);
  assert.equal(medianStoredCtr([{ impressionsCtr: 3 }, { impressionsCtr: null }, { impressionsCtr: 1 }]), 2);
  assert.equal(
    medianStoredCtr([{ impressionsCtr: 1 }, { impressionsCtr: 2 }, { impressionsCtr: 3 }, { impressionsCtr: 4 }]),
    2.5,
  );
});

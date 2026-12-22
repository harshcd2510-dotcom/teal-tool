import assert from "node:assert/strict";
import test from "node:test";
import { formatStoredCtr, impressionWeightedCtr } from "../youtube/ctr.ts";
import { assembleIntelligence, formatIntelligenceForEngine, readChannelFacts } from "./assemble.ts";
import { holdMediansByFormat } from "./hold.ts";
import { recommendRescue, rescueEligible } from "./recommend.ts";
import type { CatalogIntelligenceRow as Row } from "./types.ts";

/**
 * AT-20 — Shorts vs long-form CTR/hold baselines never mix.
 *
 * Packaging JSON shape mirrors `web/src/lib/brain/recompute.ts` (no live DB):
 * mixed catalogs store split CTR/hold and set combined browse/search CTR + holdMedian to null.
 */

const SHORT_HOLD_MIN = 80;
const SHORT_HOLD_MAX = 99;
const REGULAR_HOLD_MIN = 30;
const REGULAR_HOLD_MAX = 49;

const SHORTS_BROWSE_CTR = 11.6;
/** Raw Reach search CTR as a ratio (0.006 → 0.6%). `impressionWeightedCtr` treats values ≤1 as ratios. */
const SHORTS_SEARCH_CTR_RATIO = 0.006;
const REGULAR_BROWSE_CTR = 3.1;
const REGULAR_SEARCH_CTR = 1.8;
const SHORTS_BROWSE_IMPRESSIONS = 2000;
const SHORTS_SEARCH_IMPRESSIONS = 400;
const REGULAR_BROWSE_IMPRESSIONS = 1500;
const REGULAR_SEARCH_IMPRESSIONS = 500;

type ReachRow = {
  youtubeVideoId: string;
  impressions: number;
  impressionsCtr: number;
  trafficSourceType: "browse" | "search";
};

function video(partial: Partial<Row> & Pick<Row, "youtubeVideoId" | "title">): Row {
  return {
    catalogKind: "regular",
    durationS: 600,
    privacyStatus: "public",
    viewCount: 1000,
    avgViewPercentage: 40,
    publishedAt: new Date("2026-01-01"),
    ...partial,
  };
}

/** 20 Shorts (hold 80–99) + 20 long-form (hold 30–49). Index 19 of each format is the Rescue candidate. */
function mixedCatalog20x20(): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < 20; i += 1) {
    const rescue = i === 19;
    rows.push(
      video({
        youtubeVideoId: `short-${i}`,
        title: rescue ? "Short that held, low views" : `Short ${i}`,
        catalogKind: "short",
        durationS: 30 + (i % 5),
        avgViewPercentage: SHORT_HOLD_MIN + i,
        viewCount: rescue ? 80 : 8000 + i * 100,
      }),
    );
  }
  for (let i = 0; i < 20; i += 1) {
    const rescue = i === 19;
    rows.push(
      video({
        youtubeVideoId: `regular-${i}`,
        title: rescue ? "Long that held, low views" : `Long ${i}`,
        catalogKind: "regular",
        durationS: 600 + (i % 5) * 10,
        avgViewPercentage: REGULAR_HOLD_MIN + i,
        viewCount: rescue ? 120 : 12000 + i * 100,
      }),
    );
  }
  return rows;
}

function reachForCatalog(catalog: Row[]): ReachRow[] {
  const out: ReachRow[] = [];
  for (const row of catalog) {
    if (row.catalogKind === "short") {
      out.push({
        youtubeVideoId: row.youtubeVideoId,
        impressions: SHORTS_BROWSE_IMPRESSIONS,
        impressionsCtr: SHORTS_BROWSE_CTR,
        trafficSourceType: "browse",
      });
      out.push({
        youtubeVideoId: row.youtubeVideoId,
        impressions: SHORTS_SEARCH_IMPRESSIONS,
        impressionsCtr: SHORTS_SEARCH_CTR_RATIO,
        trafficSourceType: "search",
      });
    } else if (row.catalogKind === "regular") {
      out.push({
        youtubeVideoId: row.youtubeVideoId,
        impressions: REGULAR_BROWSE_IMPRESSIONS,
        impressionsCtr: REGULAR_BROWSE_CTR,
        trafficSourceType: "browse",
      });
      out.push({
        youtubeVideoId: row.youtubeVideoId,
        impressions: REGULAR_SEARCH_IMPRESSIONS,
        impressionsCtr: REGULAR_SEARCH_CTR,
        trafficSourceType: "search",
      });
    }
  }
  return out;
}

function bySource(rows: ReachRow[], source: ReachRow["trafficSourceType"]) {
  return rows.filter((row) => row.trafficSourceType === source);
}

function sumImpressions(rows: ReachRow[]) {
  return rows.reduce((sum, row) => sum + row.impressions, 0);
}

/** Same mixed-null combined CTR/hold contract as `recomputeBrain` packaging + content JSON. */
function packagingShapeFromCatalog(catalog: Row[]) {
  const holds = holdMediansByFormat(catalog);
  const reach = reachForCatalog(catalog);
  const shortIds = new Set(
    catalog.filter((row) => row.catalogKind === "short").map((row) => row.youtubeVideoId),
  );
  const regularIds = new Set(
    catalog.filter((row) => row.catalogKind === "regular").map((row) => row.youtubeVideoId),
  );
  const shortReach = reach.filter((row) => shortIds.has(row.youtubeVideoId));
  const regularReach = reach.filter((row) => regularIds.has(row.youtubeVideoId));
  const kindCounts = catalog.reduce(
    (acc, row) => {
      const kind = row.catalogKind ?? "regular";
      acc[kind] = (acc[kind] ?? 0) + 1;
      return acc;
    },
    {} as Record<string, number>,
  );
  const naiveCombinedBrowse = impressionWeightedCtr(bySource(reach, "browse"));
  const naiveCombinedSearch = impressionWeightedCtr(bySource(reach, "search"));
  const naiveCombinedHold = holdMediansByFormat(
    catalog.map((row) => ({ catalogKind: "regular", avgViewPercentage: row.avgViewPercentage })),
  ).holdMedian;
  return {
    holds,
    naiveCombinedBrowse,
    naiveCombinedSearch,
    naiveCombinedHold,
    packaging: {
      reachPending: false,
      reachImpressions: sumImpressions(reach),
      reachImpressionsShort: sumImpressions(shortReach),
      reachImpressionsRegular: sumImpressions(regularReach),
      videoN: catalog.length,
      learningVideoN: catalog.length,
      kindCounts,
      learningKindCounts: kindCounts,
      browseCtrMedian: holds.mixed ? null : naiveCombinedBrowse,
      searchCtrMedian: holds.mixed ? null : naiveCombinedSearch,
      browseCtrMedianShort: impressionWeightedCtr(bySource(shortReach, "browse")),
      searchCtrMedianShort: impressionWeightedCtr(bySource(shortReach, "search")),
      browseCtrMedianRegular: impressionWeightedCtr(bySource(regularReach, "browse")),
      searchCtrMedianRegular: impressionWeightedCtr(bySource(regularReach, "search")),
      formatsMixed: holds.mixed,
      note: "CTR is packaging. Never a forecast.",
    },
    content: {
      holdMedian: holds.holdMedian,
      holdMedianShort: holds.holdMedianShort,
      holdMedianRegular: holds.holdMedianRegular,
      holdNShort: holds.holdNShort,
      holdNRegular: holds.holdNRegular,
      holdFormatsMixed: holds.mixed,
      note: holds.mixed
        ? "Retention is content. Shorts and long-form hold are stored separately. Not one ladder."
        : "Retention is content.",
    },
  };
}

function evidenceFormat(rec: { evidence: string[] }) {
  const line = rec.evidence.find((item) => item.startsWith("format="));
  return line?.slice("format=".length) ?? null;
}

function comparableN(rec: { evidence: string[] }) {
  const line = rec.evidence.find((item) => /comparable n=/.test(item) || /comparable=/.test(item));
  const match = line?.match(/comparable(?: n)?=(\d+)/);
  return match ? Number(match[1]) : null;
}

test("AT-20 mixed 20+20 hold never becomes one ladder", () => {
  const catalog = mixedCatalog20x20();
  assert.equal(catalog.filter((row) => row.catalogKind === "short").length, 20);
  assert.equal(catalog.filter((row) => row.catalogKind === "regular").length, 20);

  const holds = holdMediansByFormat(catalog);
  assert.equal(holds.mixed, true);
  assert.equal(holds.holdMedian, null);
  assert.equal(holds.holdNShort, 20);
  assert.equal(holds.holdNRegular, 20);
  assert.equal(holds.holdMedianShort, 89.5);
  assert.equal(holds.holdMedianRegular, 39.5);
  assert.ok(holds.holdMedianShort! >= SHORT_HOLD_MIN && holds.holdMedianShort! <= SHORT_HOLD_MAX);
  assert.ok(holds.holdMedianRegular! >= REGULAR_HOLD_MIN && holds.holdMedianRegular! <= REGULAR_HOLD_MAX);

  const naive = holdMediansByFormat(
    catalog.map((row) => ({ catalogKind: "regular", avgViewPercentage: row.avgViewPercentage })),
  );
  assert.equal(naive.mixed, false);
  assert.equal(naive.holdMedian, 64.5);
  assert.notEqual(holds.holdMedian, naive.holdMedian);
  assert.ok(holds.holdMedianShort! > 50);
  assert.ok(holds.holdMedianRegular! < 80);
});

test("AT-20 Rescue on mixed 20+20 catalog stays same-format", () => {
  const catalog = mixedCatalog20x20();
  const recs = recommendRescue(catalog);
  assert.equal(recs.length, 2);

  const shortRec = recs.find((rec) => rec.youtubeVideoId === "short-19");
  const longRec = recs.find((rec) => rec.youtubeVideoId === "regular-19");
  assert.ok(shortRec);
  assert.ok(longRec);

  assert.equal(evidenceFormat(shortRec!), "Shorts");
  assert.ok(shortRec!.evidence.every((line) => !/format=long-form/.test(line)));
  assert.equal(comparableN(shortRec!), 19);
  assert.ok(shortRec!.evidence.some((line) => /hold=99% vs peer median 89%/.test(line)));

  assert.equal(evidenceFormat(longRec!), "long-form");
  assert.ok(longRec!.evidence.every((line) => !/format=Shorts/.test(line)));
  assert.equal(comparableN(longRec!), 19);
  assert.ok(longRec!.evidence.some((line) => /hold=49% vs peer median 39%/.test(line)));

  assert.ok(!recs.some((rec) => comparableN(rec) === 39));
});

test("AT-20 long-form with Shorts-like hold is not rescued from Shorts peers", () => {
  const shorts: Row[] = [];
  for (let i = 0; i < 20; i += 1) {
    shorts.push(
      video({
        youtubeVideoId: `peer-short-${i}`,
        title: `Short peer ${i}`,
        catalogKind: "short",
        durationS: 30,
        avgViewPercentage: SHORT_HOLD_MIN + i,
        viewCount: 9000 + i * 50,
      }),
    );
  }
  const lonelyLong = video({
    youtubeVideoId: "lonely-regular",
    title: "Long-form with Shorts-like hold",
    catalogKind: "regular",
    durationS: 600,
    avgViewPercentage: 92,
    viewCount: 40,
  });
  const catalog = [...shorts, lonelyLong];
  assert.deepEqual(recommendRescue(catalog), []);

  const result = rescueEligible(lonelyLong, catalog);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "comparable set too small");
  assert.ok(result.evidence.some((line) => line === "format=long-form"));
  assert.ok(result.evidence.some((line) => line === "comparable=0"));
  assert.ok(!result.evidence.some((line) => /format=Shorts/.test(line)));
});

test("AT-20 mediocre Shorts hold is not rescued from the long-form ladder", () => {
  const longs: Row[] = [];
  for (let i = 0; i < 20; i += 1) {
    longs.push(
      video({
        youtubeVideoId: `peer-regular-${i}`,
        title: `Long peer ${i}`,
        catalogKind: "regular",
        durationS: 600,
        avgViewPercentage: REGULAR_HOLD_MIN + i,
        viewCount: 15000 + i * 50,
      }),
    );
  }
  const shorts: Row[] = [];
  for (let i = 0; i < 19; i += 1) {
    shorts.push(
      video({
        youtubeVideoId: `short-high-${i}`,
        title: `High-hold Short ${i}`,
        catalogKind: "short",
        durationS: 32,
        avgViewPercentage: 85 + (i % 10),
        viewCount: 10000,
      }),
    );
  }
  const mediocreShort = video({
    youtubeVideoId: "short-mediocre",
    title: "Short whose hold only looks strong vs long-form",
    catalogKind: "short",
    durationS: 28,
    avgViewPercentage: 42,
    viewCount: 30,
  });
  const catalog = [...longs, ...shorts, mediocreShort];
  const longHold = holdMediansByFormat(longs);
  assert.ok(longHold.holdMedianRegular != null);
  assert.ok(
    mediocreShort.avgViewPercentage! >= longHold.holdMedianRegular!,
    "42% hold would beat the long-form ladder; same-format peers must still refuse Rescue",
  );
  const recs = recommendRescue(catalog);
  assert.ok(!recs.some((rec) => rec.youtubeVideoId === "short-mediocre"));
  assert.ok(recs.every((rec) => evidenceFormat(rec) !== "long-form"));
  assert.equal(recs.length, 0);

  const result = rescueEligible(mediocreShort, catalog);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "hold not above peers");
  assert.ok(result.evidence.some((line) => line === "format=Shorts"));
  assert.ok(!result.evidence.some((line) => /format=long-form/.test(line)));
  assert.equal(comparableN(result), 19);
});

test("AT-20 same duration cannot borrow the other catalogKind", () => {
  const shorts: Row[] = [];
  for (let i = 0; i < 20; i += 1) {
    shorts.push(
      video({
        youtubeVideoId: `dur-short-${i}`,
        title: `40s Short ${i}`,
        catalogKind: "short",
        durationS: 40,
        avgViewPercentage: 90,
        viewCount: 10000,
      }),
    );
  }
  const regularAtShortsLength = video({
    youtubeVideoId: "regular-40s",
    title: "Tagged regular at Shorts duration",
    catalogKind: "regular",
    durationS: 40,
    avgViewPercentage: 91,
    viewCount: 25,
  });
  const catalog = [...shorts, regularAtShortsLength];
  assert.deepEqual(recommendRescue(catalog), []);
  const result = rescueEligible(regularAtShortsLength, catalog);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "comparable set too small");
  assert.ok(result.evidence.some((line) => line === "comparable=0"));
  assert.ok(result.evidence.some((line) => line === "format=long-form"));
});

test("AT-20 mixed packaging facts stay split in intelligence assembly", () => {
  const catalog = mixedCatalog20x20();
  const shaped = packagingShapeFromCatalog(catalog);

  assert.equal(shaped.packaging.formatsMixed, true);
  assert.equal(shaped.packaging.browseCtrMedian, null);
  assert.equal(shaped.packaging.searchCtrMedian, null);
  assert.equal(shaped.content.holdMedian, null);
  assert.equal(shaped.content.holdFormatsMixed, true);
  assert.equal(formatStoredCtr(shaped.packaging.browseCtrMedianShort), "11.6%");
  assert.equal(formatStoredCtr(shaped.packaging.searchCtrMedianShort), "0.6%");
  assert.equal(formatStoredCtr(shaped.packaging.browseCtrMedianRegular), "3.1%");
  assert.equal(formatStoredCtr(shaped.packaging.searchCtrMedianRegular), "1.8%");
  assert.ok(shaped.naiveCombinedBrowse != null);
  assert.ok(shaped.naiveCombinedSearch != null);
  assert.notEqual(shaped.naiveCombinedBrowse, SHORTS_BROWSE_CTR);
  assert.notEqual(shaped.naiveCombinedBrowse, REGULAR_BROWSE_CTR);

  const facts = readChannelFacts("chan-a", shaped.packaging, shaped.content);
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts });
  const payload = formatIntelligenceForEngine(bundle);

  assert.ok(!bundle.claims.some((claim) => claim.id === "channel:hold-median"));
  assert.ok(!bundle.unknowns.some((claim) => claim.id === "channel:hold-median"));
  assert.ok(!bundle.claims.some((claim) => claim.id === "channel:ctr-median"));
  assert.ok(!bundle.unknowns.some((claim) => claim.id === "channel:ctr-median"));
  assert.ok(!bundle.unknowns.some((claim) => claim.id === "channel:ctr-mixed"));

  const holdShort = bundle.claims.find((claim) => claim.id === "channel:hold-median:short");
  const holdRegular = bundle.claims.find((claim) => claim.id === "channel:hold-median:regular");
  assert.ok(holdShort);
  assert.ok(holdRegular);
  assert.match(holdShort!.text, /Shorts/);
  assert.match(holdShort!.text, /n=20/);
  assert.match(holdRegular!.text, /long-form/);
  assert.match(holdRegular!.text, /n=20/);
  assert.ok(holdShort!.evidence?.includes("format=Shorts"));
  assert.ok(holdRegular!.evidence?.includes("format=long-form"));

  const ctrShort = bundle.claims.find((claim) => claim.id === "channel:ctr-median:short");
  const ctrRegular = bundle.claims.find((claim) => claim.id === "channel:ctr-median:regular");
  assert.ok(ctrShort);
  assert.ok(ctrRegular);
  assert.match(ctrShort!.text, /browse CTR/);
  assert.match(ctrShort!.text, /search CTR/);
  assert.doesNotMatch(ctrShort!.text, /comparable/i);
  assert.match(ctrRegular!.text, /browse CTR/);
  assert.match(ctrRegular!.text, /search CTR/);

  assert.ok(bundle.claims.some((claim) => claim.id === "channel:format-split"));

  assert.doesNotMatch(payload, /Median hold on the learning catalog/);
  const combinedBrowseLabel = formatStoredCtr(shaped.naiveCombinedBrowse);
  const combinedSearchLabel = formatStoredCtr(shaped.naiveCombinedSearch);
  assert.ok(combinedBrowseLabel);
  assert.ok(combinedSearchLabel);
  assert.notEqual(combinedBrowseLabel, formatStoredCtr(SHORTS_BROWSE_CTR));
  assert.notEqual(combinedBrowseLabel, formatStoredCtr(REGULAR_BROWSE_CTR));
  assert.match(payload, /11\.6%/);
  assert.match(payload, /0\.6%/);
  assert.match(payload, /3\.1%/);
  assert.match(payload, /1\.8%/);
  assert.match(payload, /Median hold on Shorts is 90%/);
  assert.match(payload, /Median hold on long-form is 40%/);
  assert.doesNotMatch(payload, new RegExp(combinedBrowseLabel.replaceAll(".", "\\.")));
  assert.doesNotMatch(payload, new RegExp(combinedSearchLabel.replaceAll(".", "\\.")));
});

test("AT-20 stale combined CTR/hold numbers are ignored when split fields exist", () => {
  const catalog = mixedCatalog20x20();
  const shaped = packagingShapeFromCatalog(catalog);
  const stalePackaging = {
    ...shaped.packaging,
    browseCtrMedian: shaped.naiveCombinedBrowse,
    searchCtrMedian: shaped.naiveCombinedSearch,
  };
  const staleContent = {
    ...shaped.content,
    holdMedian: shaped.naiveCombinedHold,
  };
  const bundle = assembleIntelligence({
    channelId: "chan-a",
    memoryOn: true,
    facts: readChannelFacts("chan-a", stalePackaging, staleContent),
  });
  const payload = formatIntelligenceForEngine(bundle);
  assert.ok(!bundle.claims.some((claim) => claim.id === "channel:ctr-median"));
  assert.ok(!bundle.claims.some((claim) => claim.id === "channel:hold-median"));
  assert.ok(bundle.claims.some((claim) => claim.id === "channel:ctr-median:short"));
  assert.ok(bundle.claims.some((claim) => claim.id === "channel:ctr-median:regular"));
  assert.ok(bundle.claims.some((claim) => claim.id === "channel:hold-median:short"));
  assert.ok(bundle.claims.some((claim) => claim.id === "channel:hold-median:regular"));
  const combinedBrowseLabel = formatStoredCtr(shaped.naiveCombinedBrowse);
  assert.ok(combinedBrowseLabel);
  assert.doesNotMatch(payload, new RegExp(combinedBrowseLabel.replaceAll(".", "\\.")));
  assert.doesNotMatch(payload, /Median hold on the learning catalog/);
});

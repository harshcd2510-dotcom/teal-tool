import assert from "node:assert/strict";
import test from "node:test";
import { MIN_LESSON_EVIDENCE, MIN_VIDEO_IMPRESSIONS } from "./thresholds.ts";
import { draftVerifiedLessons, readBrainFacts, type BrainFacts } from "./verified-lessons.ts";

function emptyFacts(partial: Partial<BrainFacts> = {}): BrainFacts {
  return {
    learningVideoN: 0,
    reachImpressions: null,
    reachImpressionsShort: null,
    reachImpressionsRegular: null,
    browseCtrMedian: null,
    searchCtrMedian: null,
    browseCtrMedianShort: null,
    searchCtrMedianShort: null,
    browseCtrMedianRegular: null,
    searchCtrMedianRegular: null,
    holdMedian: null,
    holdMedianShort: null,
    holdMedianRegular: null,
    holdNShort: null,
    holdNRegular: null,
    holdFormatsMixed: false,
    kindCounts: {},
    ...partial,
  };
}

function packagingBelief(format: string): string {
  return `This channel has enough ${format} Reach n and thumbnail impressions to cite stored packaging CTR in words. Do not claim a title pattern caused the CTR. Do not treat browse and search as one ranking. Do not rank Shorts and long-form on one ladder.`;
}

function contentBelief(format: string, hold: number, n: number): string {
  return `Median hold on ${format} is ${Math.round(hold)}% (n=${n}). Retention is content. Do not turn this into a predicted lift. Do not compare Shorts and long-form on one ladder.`;
}

test("readBrainFacts prefers learningVideoN, floors, and never goes below 0", () => {
  assert.equal(readBrainFacts({ learningVideoN: 8.9, videoN: 99 }, {}).learningVideoN, 8);
  assert.equal(readBrainFacts({ videoN: 7.2 }, {}).learningVideoN, 7);
  assert.equal(readBrainFacts({ learningVideoN: -4 }, {}).learningVideoN, 0);
  assert.equal(readBrainFacts({}, {}).learningVideoN, 0);
});

test("readBrainFacts parses finite numeric strings and rejects the rest", () => {
  const facts = readBrainFacts(
    {
      learningVideoN: "12",
      reachImpressions: "2500",
      browseCtrMedian: "",
      searchCtrMedian: "not-a-number",
      reachImpressionsShort: Number.POSITIVE_INFINITY,
      reachImpressionsRegular: Number.NaN,
    },
    { holdMedian: "41.6", holdNShort: "  " },
  );
  assert.equal(facts.learningVideoN, 12);
  assert.equal(facts.reachImpressions, 2500);
  assert.equal(facts.browseCtrMedian, null);
  assert.equal(facts.searchCtrMedian, null);
  assert.equal(facts.reachImpressionsShort, null);
  assert.equal(facts.reachImpressionsRegular, null);
  assert.equal(facts.holdMedian, 41.6);
  assert.equal(facts.holdNShort, null);
});

test("readBrainFacts prefers learningKindCounts and keeps only finite counts", () => {
  const facts = readBrainFacts(
    {
      learningKindCounts: { short: "3", regular: 9, replay: "nope", livestream: Number.NaN },
      kindCounts: { short: 99, regular: 99 },
    },
    {},
  );
  assert.deepEqual(facts.kindCounts, { short: 3, regular: 9 });
  assert.deepEqual(readBrainFacts({ kindCounts: { regular: 4 } }, {}).kindCounts, { regular: 4 });
  assert.deepEqual(readBrainFacts({ kindCounts: ["regular"] }, {}).kindCounts, {});
});

test("readBrainFacts marks mixed formats from the flag or from short+regular counts", () => {
  assert.equal(readBrainFacts({ kindCounts: { regular: 8 } }, { holdFormatsMixed: true }).holdFormatsMixed, true);
  assert.equal(
    readBrainFacts({ kindCounts: { short: 2, regular: 3 } }, { holdFormatsMixed: false }).holdFormatsMixed,
    true,
  );
  assert.equal(readBrainFacts({ kindCounts: { regular: 8 } }, { holdFormatsMixed: false }).holdFormatsMixed, false);
  assert.equal(readBrainFacts({ kindCounts: { short: 4 } }, {}).holdFormatsMixed, false);
});

test("draftVerifiedLessons: eligible unmixed long-form catalog drafts packaging + combined content", () => {
  const drafts = draftVerifiedLessons(
    emptyFacts({
      learningVideoN: 8,
      reachImpressions: MIN_VIDEO_IMPRESSIONS,
      browseCtrMedian: 4.2,
      kindCounts: { regular: 8 },
      holdMedian: 44.4,
    }),
  );
  assert.deepEqual(drafts, [
    { key: "verified:packaging", kind: "packaging", belief: packagingBelief("long-form") },
    { key: "verified:content", kind: "content", belief: contentBelief("the learning catalog", 44.4, 8) },
  ]);
});

test("draftVerifiedLessons: unmixed catalog with Shorts n uses Shorts packaging wording", () => {
  const drafts = draftVerifiedLessons(
    emptyFacts({
      learningVideoN: MIN_LESSON_EVIDENCE,
      reachImpressions: MIN_VIDEO_IMPRESSIONS,
      searchCtrMedian: 0.9,
      kindCounts: { short: MIN_LESSON_EVIDENCE },
    }),
  );
  assert.deepEqual(
    drafts.filter((item) => item.kind === "packaging"),
    [{ key: "verified:packaging", kind: "packaging", belief: packagingBelief("Shorts") }],
  );
});

test("draftVerifiedLessons: packaging needs impressions, n, and at least one CTR", () => {
  const base = emptyFacts({
    learningVideoN: MIN_LESSON_EVIDENCE,
    reachImpressions: MIN_VIDEO_IMPRESSIONS,
    browseCtrMedian: 4,
    kindCounts: { regular: MIN_LESSON_EVIDENCE },
  });
  assert.equal(draftVerifiedLessons({ ...base, reachImpressions: MIN_VIDEO_IMPRESSIONS - 1 }).length, 0);
  assert.equal(draftVerifiedLessons({ ...base, learningVideoN: MIN_LESSON_EVIDENCE - 1 }).length, 0);
  assert.equal(draftVerifiedLessons({ ...base, browseCtrMedian: null, searchCtrMedian: null }).length, 0);
  assert.equal(draftVerifiedLessons({ ...base, reachImpressions: null }).length, 0);
});

test("draftVerifiedLessons: mixed catalogs split packaging and never emit one combined packaging key", () => {
  const drafts = draftVerifiedLessons(
    emptyFacts({
      learningVideoN: 16,
      holdFormatsMixed: true,
      kindCounts: { short: 8, regular: 8 },
      reachImpressions: 50_000,
      browseCtrMedian: 9,
      searchCtrMedian: 2,
      reachImpressionsShort: MIN_VIDEO_IMPRESSIONS,
      browseCtrMedianShort: 8.1,
      reachImpressionsRegular: MIN_VIDEO_IMPRESSIONS,
      searchCtrMedianRegular: 1.1,
    }),
  );
  assert.ok(!drafts.some((item) => item.key === "verified:packaging"));
  assert.deepEqual(
    drafts.filter((item) => item.kind === "packaging"),
    [
      { key: "verified:packaging:short", kind: "packaging", belief: packagingBelief("Shorts") },
      { key: "verified:packaging:regular", kind: "packaging", belief: packagingBelief("long-form") },
    ],
  );
});

test("draftVerifiedLessons: mixed packaging is eligible with search CTR only", () => {
  const drafts = draftVerifiedLessons(
    emptyFacts({
      holdFormatsMixed: true,
      kindCounts: { short: MIN_LESSON_EVIDENCE, regular: MIN_LESSON_EVIDENCE },
      reachImpressionsShort: MIN_VIDEO_IMPRESSIONS,
      searchCtrMedianShort: 0.53,
      reachImpressionsRegular: MIN_VIDEO_IMPRESSIONS,
    }),
  );
  assert.ok(drafts.some((item) => item.key === "verified:packaging:short"));
  assert.ok(!drafts.some((item) => item.key === "verified:packaging:regular"));
});

test("draftVerifiedLessons: split content lessons follow per-format hold n", () => {
  const drafts = draftVerifiedLessons(
    emptyFacts({
      holdFormatsMixed: true,
      kindCounts: { short: 11, regular: 3 },
      holdMedian: 29,
      holdMedianShort: 48.2,
      holdMedianRegular: 2.3,
      holdNShort: MIN_LESSON_EVIDENCE,
      holdNRegular: MIN_LESSON_EVIDENCE - 1,
    }),
  );
  assert.ok(!drafts.some((item) => item.key === "verified:content"));
  assert.deepEqual(
    drafts.filter((item) => item.kind === "content"),
    [
      {
        key: "verified:content:short",
        kind: "content",
        belief: contentBelief("Shorts", 48.2, MIN_LESSON_EVIDENCE),
      },
    ],
  );
});

test("draftVerifiedLessons: combined catalog content only when unmixed and split holds are absent", () => {
  const unmixedSplit = draftVerifiedLessons(
    emptyFacts({
      learningVideoN: 8,
      kindCounts: { regular: 8 },
      holdMedian: 40,
      holdMedianRegular: 41,
      holdNRegular: 8,
    }),
  );
  assert.ok(unmixedSplit.some((item) => item.key === "verified:content:regular"));
  assert.ok(!unmixedSplit.some((item) => item.key === "verified:content"));

  const mixedCombined = draftVerifiedLessons(
    emptyFacts({
      learningVideoN: 8,
      holdFormatsMixed: true,
      holdMedian: 40,
    }),
  );
  assert.equal(
    mixedCombined.filter((item) => item.kind === "content").length,
    0,
  );
});

test("draftVerifiedLessons: content belief rounds hold and never invents a 20–30s structure rule", () => {
  const drafts = draftVerifiedLessons(
    emptyFacts({
      learningVideoN: 6,
      holdMedian: 40.5,
    }),
  );
  const content = drafts.find((item) => item.key === "verified:content");
  assert.ok(content);
  assert.equal(content.belief, contentBelief("the learning catalog", 40.5, 6));
  assert.match(content.belief, /41%/);
  assert.ok(!drafts.some((item) => item.key === "verified:structure"));
  assert.ok(!drafts.some((item) => /20\s*[–-]\s*30/.test(item.belief)));
});

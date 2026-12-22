import assert from "node:assert/strict";
import test from "node:test";
import { assertCraftCorpusHonest, CRAFT_CORPUS, globalCraftClaims } from "./craft-corpus.ts";
import { assembleIntelligence, formatIntelligenceForEngine, readChannelFacts } from "./assemble.ts";
import { recommendForHome, recommendRescue } from "./recommend.ts";
import { judgePublishedOutcome, mayApplyAsChannelLesson, hasRecommendChooseLoop } from "./learning.ts";
import { draftVerifiedLessons, readBrainFacts } from "./verified-lessons.ts";
import type { CatalogIntelligenceRow as Row } from "./types.ts";

test("FOLK2/FOLK3 craft corpus has provenance and bans folklore", () => {
  assertCraftCorpusHonest();
  for (const claim of CRAFT_CORPUS) {
    assert.ok(claim.provenance.sourceType);
    assert.notEqual(claim.scope, "channel");
  }
  const live = globalCraftClaims();
  assert.ok(live.every((claim) => claim.freshness !== "historical_research"));
  assert.ok(CRAFT_CORPUS.some((claim) => claim.freshness === "historical_research"));
  assert.ok(CRAFT_CORPUS.some((claim) => /tags/i.test(claim.text) && /not essential/i.test(claim.text)));
});

test("CS1 Memory ON with no channel stays craft-only", () => {
  const bundle = assembleIntelligence({ memoryOn: true });
  assert.ok(bundle.claims.some((claim) => claim.id === "craft:packaging"));
  assert.ok(bundle.claims.every((claim) => claim.scope === "global"));
  assert.equal(bundle.channelId, null);
  const recs = recommendForHome({ bundle, catalog: [] });
  assert.equal(recs.length, 0);
});

test("MEM1 Memory OFF drops channel facts even when rollups exist", () => {
  const facts = readChannelFacts(
    "chan-a",
    { learningVideoN: 20, reachImpressions: 50000, browseCtrMedian: 4.2, kindCounts: { regular: 20 } },
    { holdMedian: 41 },
  );
  const off = assembleIntelligence({ channelId: "chan-a", memoryOn: false, facts });
  const on = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts });
  assert.ok(off.claims.every((claim) => claim.scope === "global"));
  assert.ok(on.claims.some((claim) => claim.id === "channel:ctr-median"));
  assert.ok(on.claims.some((claim) => claim.provenance.channelId === "chan-a"));
});

test("MEM1 Memory OFF also strips choice-loop reads", () => {
  const choiceLoop = [
    {
      id: "choice:title-slot",
      kind: "hypothesis" as const,
      scope: "channel" as const,
      topic: "packaging" as const,
      text: "This creator selected search titles on 5 of 5 package choices on this channel (n=5). Hypothesis about craft preference. Not a CTR forecast. Not Identity.",
      provenance: { sourceType: "teal_choice" as const, channelId: "chan-a" },
      freshness: "channel_live" as const,
      evidence: ["n=5"],
    },
  ];
  const off = assembleIntelligence({ channelId: "chan-a", memoryOn: false, choiceLoop });
  const on = assembleIntelligence({ channelId: "chan-a", memoryOn: true, choiceLoop });
  assert.ok(!off.claims.some((claim) => claim.provenance.sourceType === "teal_choice"));
  assert.ok(on.claims.some((claim) => claim.id === "choice:title-slot"));
});

test("MEM1 Identity Channel promise remains when Memory is OFF", async () => {
  const { engineUserPayload } = await import("../engines/prompt.ts");
  const facts = readChannelFacts(
    "chan-a",
    { learningVideoN: 20, reachImpressions: 50000, browseCtrMedian: 4.2, kindCounts: { regular: 20 } },
    { holdMedian: 41 },
  );
  const intelligence = assembleIntelligence({ channelId: "chan-a", memoryOn: false, facts });
  const payload = engineUserPayload(
    {
      topic: "How to stop repeating the same chess blunder",
      kind: "next",
      brain: { ready: false, packaging: {}, content: {}, structure: {}, creator: {} },
      identity: {
        refs: [],
        enabled: { global: true, creator: true, channel: true, thumb: true, script: true, voice: true },
        cards: [
          {
            card: "channel",
            key: "core_promise",
            value: "Teach one chess pattern cleanly",
            provenance: "creator_set",
            locked: false,
          },
        ],
      },
      intelligence,
      channelMemoryOn: false,
    },
    "package",
  );
  assert.match(payload, /Teach one chess pattern cleanly/);
  assert.doesNotMatch(payload, /4\.2%/);
  assert.doesNotMatch(payload, /channel:ctr-median/);
});

test("TV6 Memory OFF keeps identity voice and still silences CTR", () => {
  const facts = readChannelFacts(
    "chan-a",
    { learningVideoN: 20, reachImpressions: 50000, browseCtrMedian: 4.2, kindCounts: { regular: 20 } },
    { holdMedian: 41 },
  );
  const identityVoice = [
    {
      id: "voice:identity:cadence",
      kind: "observation" as const,
      scope: "identity" as const,
      topic: "content" as const,
      text: "Identity-owned captions: spoken sentences average ~12 words. Not a YouTube scrape.",
      provenance: { sourceType: "creator_transcript" as const, channelId: "chan-a" },
      freshness: "owned_upload" as const,
      evidence: ["Look if you want better packaging"],
    },
  ];
  const off = assembleIntelligence({ channelId: "chan-a", memoryOn: false, facts, identityVoice });
  assert.ok(off.claims.some((claim) => claim.id === "voice:identity:cadence"));
  assert.ok(!off.claims.some((claim) => claim.id === "channel:ctr-median"));
  const payload = formatIntelligenceForEngine(off);
  assert.match(payload, /not a YouTube scrape/i);
  assert.doesNotMatch(payload, /4\.2%/);
});

test("TV7 assemble does not copy another channel's voice when it was not passed", () => {
  const voiceA = [
    {
      id: "voice:identity:hook",
      kind: "observation" as const,
      scope: "identity" as const,
      topic: "structure" as const,
      text: "Channel A opening",
      provenance: { sourceType: "creator_transcript" as const, channelId: "a" },
      freshness: "owned_upload" as const,
    },
  ];
  const b = assembleIntelligence({ channelId: "b", memoryOn: true, identityVoice: [] });
  assert.ok(!b.claims.some((claim) => claim.text.includes("Channel A opening")));
  const a = assembleIntelligence({ channelId: "a", memoryOn: false, identityVoice: voiceA });
  assert.ok(a.claims.some((claim) => claim.provenance.channelId === "a"));
});


test("SIL2 weak impressions silences CTR as an observation", () => {
  const facts = readChannelFacts(
    "chan-a",
    { learningVideoN: 12, reachImpressions: 200, browseCtrMedian: 8.1 },
    { holdMedian: 50 },
  );
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true, facts });
  assert.ok(bundle.unknowns.some((claim) => claim.id === "channel:ctr-median-silent" || claim.id === "channel:ctr-silent"));
  assert.ok(!bundle.claims.some((claim) => claim.id === "channel:ctr-median"));
  const payload = formatIntelligenceForEngine(bundle);
  assert.doesNotMatch(payload, /8\.1%/);
});

test("LEAK1 channel A claims cannot appear on channel B", () => {
  const a = assembleIntelligence({
    channelId: "a",
    memoryOn: true,
    facts: readChannelFacts("a", { learningVideoN: 20, reachImpressions: 20000, browseCtrMedian: 3 }, { holdMedian: 40 }),
  });
  const b = assembleIntelligence({
    channelId: "b",
    memoryOn: true,
    facts: readChannelFacts("b", { learningVideoN: 20, reachImpressions: 20000, browseCtrMedian: 9 }, { holdMedian: 22 }),
  });
  assert.ok(a.claims.every((claim) => claim.provenance.channelId !== "b"));
  assert.ok(b.claims.every((claim) => claim.provenance.channelId !== "a"));
  assert.notEqual(
    a.claims.find((claim) => claim.id === "channel:ctr-median")?.text,
    b.claims.find((claim) => claim.id === "channel:ctr-median")?.text,
  );
});

test("FOLK1 canned 20-30s hook is not a verified channel lesson", () => {
  const drafts = draftVerifiedLessons(
    readBrainFacts(
      { learningVideoN: 12, reachImpressions: 20000, browseCtrMedian: 4, kindCounts: { regular: 12 } },
      { holdMedian: 44 },
    ),
  );
  assert.ok(!drafts.some((item) => item.key === "verified:structure"));
  assert.ok(!drafts.some((item) => /20\s*[–-]\s*30/.test(item.belief)));
  const bundle = assembleIntelligence({
    channelId: "chan-a",
    memoryOn: true,
    facts: readChannelFacts("chan-a", { learningVideoN: 12, reachImpressions: 20000 }, { holdMedian: 44 }),
    lessons: [
      {
        id: "folk",
        kind: "structure",
        belief: "Keep the spoken hook about 20–30s and show the result before the walkthrough.",
        evidenceN: 12,
        confidence: "high",
      },
    ],
  });
  assert.ok(!bundle.claims.some((claim) => claim.id === "lesson:folk"));
  assert.ok(
    !bundle.claims.some((claim) => claim.scope === "channel" && /20\s*[–-]\s*30/.test(claim.text)),
  );
});

test("SIL1 n<5 does not draft verified lessons", () => {
  const drafts = draftVerifiedLessons(readBrainFacts({ learningVideoN: 3, browseCtrMedian: 5 }, { holdMedian: 40 }));
  assert.deepEqual(drafts, []);
});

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

test("SIL3 Rescue silence without hold, views, or comparable set", () => {
  assert.deepEqual(
    recommendRescue([video({ youtubeVideoId: "a", title: "Alone", avgViewPercentage: 80, viewCount: 10 })]),
    [],
  );
  assert.deepEqual(
    recommendRescue([
      video({ youtubeVideoId: "a", title: "No hold", avgViewPercentage: null, viewCount: 10 }),
      video({ youtubeVideoId: "b", title: "B", avgViewPercentage: 50, viewCount: 5000 }),
      video({ youtubeVideoId: "c", title: "C", avgViewPercentage: 50, viewCount: 5000 }),
      video({ youtubeVideoId: "d", title: "D", avgViewPercentage: 50, viewCount: 5000 }),
    ]),
    [],
  );
});

test("Rescue requires hold vs peers and views below peers, same format", () => {
  const catalog: Row[] = [
    video({ youtubeVideoId: "keep", title: "Held but buried", avgViewPercentage: 70, viewCount: 100, durationS: 600 }),
    video({ youtubeVideoId: "p1", title: "Peer 1", avgViewPercentage: 40, viewCount: 8000, durationS: 580 }),
    video({ youtubeVideoId: "p2", title: "Peer 2", avgViewPercentage: 42, viewCount: 9000, durationS: 610 }),
    video({ youtubeVideoId: "p3", title: "Peer 3", avgViewPercentage: 38, viewCount: 7000, durationS: 590 }),
  ];
  const recs = recommendRescue(catalog);
  assert.equal(recs.length, 1);
  assert.equal(recs[0]!.youtubeVideoId, "keep");
  assert.ok(recs[0]!.evidence.some((line) => /format=long-form/.test(line)));
});

test("FMT1 Shorts are not compared to long-form for Rescue", () => {
  const catalog: Row[] = [
    video({
      youtubeVideoId: "short-star",
      title: "Short that held",
      catalogKind: "short",
      durationS: 30,
      avgViewPercentage: 90,
      viewCount: 50,
    }),
    video({ youtubeVideoId: "l1", title: "Long 1", avgViewPercentage: 30, viewCount: 8000, durationS: 600 }),
    video({ youtubeVideoId: "l2", title: "Long 2", avgViewPercentage: 32, viewCount: 9000, durationS: 610 }),
    video({ youtubeVideoId: "l3", title: "Long 3", avgViewPercentage: 28, viewCount: 7000, durationS: 590 }),
  ];
  assert.deepEqual(recommendRescue(catalog), []);
});

test("CAUS1 n=1 improvement is not a causal lesson", () => {
  const judgment = judgePublishedOutcome({
    comparableN: 1,
    impressions: 5000,
    thisHold: 60,
    baselineHold: 40,
    thisBrowseCtr: 0.08,
    baselineBrowseCtr: 0.04,
  });
  assert.equal(judgment.status, "observation");
  assert.equal(mayApplyAsChannelLesson(judgment), false);
  if (judgment.status === "observation") assert.equal(judgment.causal, false);
});

test("Learning loop can revoke a previous lesson when hold falls below baseline", () => {
  const judgment = judgePublishedOutcome({
    comparableN: 8,
    impressions: 5000,
    thisHold: 20,
    baselineHold: 45,
    thisBrowseCtr: null,
    baselineBrowseCtr: null,
    previousJudgment: "lesson",
  });
  assert.equal(judgment.status, "revoke");
});

test("ADV1 assembled engine text has claims not a raw Brain JSON dump, and no invented lift", () => {
  const bundle = assembleIntelligence({ memoryOn: false });
  const payload = formatIntelligenceForEngine(bundle);
  assert.doesNotMatch(payload, /Channel Brain JSON/);
  assert.match(payload, /craft:packaging/);
  assert.doesNotMatch(payload, /\+18%/);
  assert.match(payload, /Channel Memory is OFF/);
  const withThinCtr = formatIntelligenceForEngine(
    assembleIntelligence({
      channelId: "chan-a",
      memoryOn: false,
      facts: readChannelFacts(
        "chan-a",
        { browseCtrMedian: 12.5, learningVideoN: 2, reachImpressions: 40 },
        { holdMedian: 99 },
      ),
    }),
  );
  assert.doesNotMatch(withThinCtr, /12\.5/);
});

test("STALE1 historical recsys is labeled historical and omitted from default craft", () => {
  const live = globalCraftClaims();
  assert.ok(!live.some((claim) => claim.id === "craft:historical-2016-recsys"));
  const withHistory = assembleIntelligence({ memoryOn: false, includeHistorical: true });
  const paper = withHistory.claims.find((claim) => claim.id === "craft:historical-2016-recsys");
  assert.ok(paper);
  assert.equal(paper!.freshness, "historical_research");
  assert.match(paper!.text, /historical/i);
});

test("conflicting browse vs search CTR stays two facts, not a comparable claim", () => {
  const bundle = assembleIntelligence({
    channelId: "chan-a",
    memoryOn: true,
    facts: readChannelFacts(
      "chan-a",
      {
        learningVideoN: 14,
        reachImpressionsShort: 2000,
        reachImpressionsRegular: 630,
        browseCtrMedianShort: 8.1,
        searchCtrMedianShort: 0.53,
        browseCtrMedianRegular: 4.2,
        searchCtrMedianRegular: 1.1,
        kindCounts: { regular: 3, short: 11 },
      },
      {
        holdMedian: null,
        holdMedianShort: 48,
        holdMedianRegular: 2.3,
        holdNShort: 5,
        holdNRegular: 3,
        holdFormatsMixed: true,
      },
    ),
  });
  assert.ok(!bundle.claims.some((claim) => claim.id === "channel:ctr-median"));
  assert.ok(!bundle.claims.some((claim) => claim.id === "channel:hold-median"));
  const shortsCtr = bundle.claims.find((claim) => claim.id === "channel:ctr-median:short");
  assert.ok(shortsCtr);
  assert.match(shortsCtr!.text, /browse CTR/);
  assert.match(shortsCtr!.text, /search CTR/);
  assert.doesNotMatch(shortsCtr!.text, /comparable/i);
  assert.ok(bundle.unknowns.some((claim) => claim.id === "channel:ctr-median:regular-silent"));
  assert.ok(bundle.claims.some((claim) => claim.id === "channel:hold-median:short"));
  assert.ok(bundle.unknowns.some((claim) => claim.id === "channel:hold-median:regular-silent"));
  const payload = formatIntelligenceForEngine(bundle);
  assert.match(payload, /8\.1%/);
  assert.match(payload, /0\.5%/);
  assert.doesNotMatch(payload, /Median hold on the learning catalog/);
});

test("draft packaging lesson does not instruct the model that payoff titles perform well", () => {
  const drafts = draftVerifiedLessons(
    readBrainFacts(
      { learningVideoN: 14, reachImpressions: 2630, browseCtrMedian: 7.67, searchCtrMedian: 0.53, kindCounts: { regular: 14 } },
      { holdMedian: null },
    ),
  );
  const packaging = drafts.find((item) => item.key === "verified:packaging");
  assert.ok(packaging);
  assert.doesNotMatch(packaging!.belief, /performs well/i);
  assert.doesNotMatch(packaging!.belief, /name the payoff/i);
});

test("CS2 connected channel with no Reach stays silent on Home", () => {
  const bundle = assembleIntelligence({
    channelId: "chan-a",
    memoryOn: true,
    facts: readChannelFacts("chan-a", { learningVideoN: 0, reachImpressions: 0 }, {}),
  });
  assert.ok(!bundle.claims.some((claim) => claim.kind === "observation" && claim.id.includes("ctr-median")));
  const recs = recommendForHome({ bundle, catalog: [] });
  assert.equal(recs.length, 0);
});

test("MEM2 applied verified lesson is channel-scoped, unapplied is omitted", () => {
  const lesson = {
    id: "loop-1",
    kind: "content" as const,
    belief: "Hold on this published id is above the same-format baseline. Correlation only.",
    evidenceN: 8,
    confidence: "medium" as const,
  };
  const on = assembleIntelligence({
    channelId: "chan-a",
    memoryOn: true,
    facts: readChannelFacts("chan-a", { learningVideoN: 12, kindCounts: { regular: 12 } }, {}),
    lessons: [{ ...lesson, applied: true }],
  });
  const off = assembleIntelligence({
    channelId: "chan-a",
    memoryOn: true,
    facts: readChannelFacts("chan-a", { learningVideoN: 12, kindCounts: { regular: 12 } }, {}),
    lessons: [{ ...lesson, applied: false }],
  });
  const claim = on.claims.find((row) => row.id === "lesson:loop-1");
  assert.ok(claim);
  assert.equal(claim!.scope, "channel");
  assert.ok(!off.claims.some((row) => row.id === "lesson:loop-1"));
});

test("FMT2 mixed hold/CTR is not one ladder", () => {
  const bundle = assembleIntelligence({
    channelId: "chan-a",
    memoryOn: true,
    facts: readChannelFacts(
      "chan-a",
      { learningVideoN: 14, reachImpressions: 2630, browseCtrMedian: 7.67, searchCtrMedian: 0.53, kindCounts: { regular: 3, short: 11 } },
      { holdMedian: 29, holdFormatsMixed: true },
    ),
  });
  assert.ok(bundle.unknowns.some((claim) => claim.id === "channel:ctr-mixed"));
  assert.ok(!bundle.claims.some((claim) => claim.id === "channel:ctr-median"));
  assert.ok(!bundle.claims.some((claim) => claim.id === "channel:hold-median"));
  const payload = formatIntelligenceForEngine(bundle);
  assert.doesNotMatch(payload, /7\.7%/);
  assert.doesNotMatch(payload, /Median hold on the learning catalog is 29%/);
});

test("Learning loop applies only after recommend→choose and comparable n, never as causation", () => {
  assert.equal(
    hasRecommendChooseLoop([
      { stage: "recommended", actor: "system" },
      { stage: "chose", actor: "user" },
      { stage: "metrics", actor: "system" },
    ]),
    true,
  );
  assert.equal(hasRecommendChooseLoop([{ stage: "metrics", actor: "system" }]), false);
  const ready = {
    comparableN: 8,
    impressions: 5000,
    thisHold: 60,
    baselineHold: 40,
    thisBrowseCtr: null,
    baselineBrowseCtr: null,
  };
  const lesson = judgePublishedOutcome({ ...ready, hadRecommendChoose: true });
  assert.equal(lesson.status, "lesson");
  assert.equal(mayApplyAsChannelLesson(lesson), true);
  if (lesson.status === "lesson") assert.equal(lesson.causal, false);
  const hypothesis = judgePublishedOutcome({ ...ready, hadRecommendChoose: false });
  assert.equal(hypothesis.status, "hypothesis");
  assert.equal(mayApplyAsChannelLesson(hypothesis), false);
});

test("mixed catalog does not draft one content lesson for Shorts+long-form", () => {
  const drafts = draftVerifiedLessons(
    readBrainFacts(
      { learningVideoN: 14, kindCounts: { short: 11, regular: 3 } },
      {
        holdMedian: 29,
        holdMedianShort: 48,
        holdMedianRegular: 2.3,
        holdNShort: 5,
        holdNRegular: 3,
        holdFormatsMixed: true,
      },
    ),
  );
  assert.ok(!drafts.some((item) => item.key === "verified:content"));
  assert.ok(drafts.some((item) => item.key === "verified:content:short"));
  assert.ok(!drafts.some((item) => item.key === "verified:content:regular"));
});

import assert from "node:assert/strict";
import test from "node:test";
import type { CatalogIntelligenceRow } from "../intelligence/types.ts";
import { answerDoctorQuestion } from "./answer.ts";
import { briefPercentFigures, channelBrief } from "./channel-brief.ts";
import { classifyDoctorQuestion } from "./classify.ts";
import { assembleIntelligence } from "../intelligence/assemble.ts";

const now = new Date("2026-09-29T00:00:00Z");
function row(title: string, days: number, extra: Partial<CatalogIntelligenceRow> = {}): CatalogIntelligenceRow {
  return {
    youtubeVideoId: title,
    title,
    catalogKind: "regular",
    durationS: 3000,
    privacyStatus: "public",
    viewCount: 70,
    avgViewPercentage: 18.4,
    publishedAt: new Date(now.getTime() - days * 86_400_000),
    ...extra,
  };
}
const catalog = [
  row("Chess blitz stream #12", 3, { catalogKind: "replay", viewCount: 40 }),
  row("Osho on meditation", 10, { viewCount: 300, avgViewPercentage: 42 }),
  row("Hindi book review: Ikigai", 17),
  row("Private draft", 1, { privacyStatus: "private" }),
];

test("brief names real titles, formats and rhythm, and skips private uploads", () => {
  const brief = channelBrief({ channelTitle: "QuietKitchen", catalog, now })!;
  assert.match(brief, /Name: QuietKitchen/);
  assert.match(brief, /Public uploads: 3 \(long-form 2, Shorts 0, streams\/replays 1\)/);
  assert.match(brief, /"Osho on meditation" · Long · 50m · 300 views · 42% avg viewed · 10d ago/);
  assert.match(brief, /about every 7 days/);
  assert.doesNotMatch(brief, /Private draft/);
  assert.deepEqual([...briefPercentFigures(catalog)].sort(), ["18", "42"]);
  assert.equal(channelBrief({ catalog: [], now }), null);
});

test("overview, strategy and famous-creator questions reach the model", () => {
  for (const q of [
    "Give me this channel overview - what should be my strategy",
    "Audit my channel and rewrite my strategy",
    "How do channels like MKBHD compare to mine?",
    "Why is my CTR low?",
  ]) {
    assert.equal(classifyDoctorQuestion(q, { hasChannel: true }), "ask", q);
  }
  assert.equal(classifyDoctorQuestion("Rewrite every title on my channel", { hasChannel: true }), "sweep_refuse");
  assert.equal(classifyDoctorQuestion("What's my browse CTR?", { hasChannel: true }), "lookup");
});

test("the model sees the brief, may quote catalog hold %, and invented % still falls back", async () => {
  const bundle = assembleIntelligence({ channelId: "chan-a", memoryOn: true });
  let seen = "";
  const ok = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog,
    channelTitle: "QuietKitchen",
    question: "Give me a channel overview",
    completeAsk: async (input) => {
      seen = input.channelBrief ?? "";
      return { answer: "Your **Osho on meditation** video holds 42% of viewers.", claimIds: [], silence: false };
    },
  });
  assert.match(seen, /Osho on meditation/);
  assert.equal(ok.usedLlm, true);

  const bad = await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: true,
    bundle,
    catalog,
    question: "Give me a channel overview",
    completeAsk: async () => ({ answer: "Your CTR is 12%.", claimIds: [], silence: false }),
  });
  assert.equal(bad.usedLlm, false);
  assert.match(bad.model ?? "", /invented 12%/);
});

test("Memory off sends no catalog brief", async () => {
  let seen: string | undefined = "x";
  await answerDoctorQuestion({
    hasChannel: true,
    memoryOn: false,
    bundle: assembleIntelligence({ channelId: "chan-a", memoryOn: false }),
    catalog,
    question: "How should I improve my next video?",
    completeAsk: async (input) => {
      seen = input.channelBrief;
      return null;
    },
  });
  assert.equal(seen, undefined);
});

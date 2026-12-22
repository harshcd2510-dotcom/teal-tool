import assert from "node:assert/strict";
import test from "node:test";
import { selectRelatedCatalogVideos, tokenizeTopic } from "./related-from-catalog.ts";

test("tokenizeTopic drops stopwords and short tokens", () => {
  assert.deepEqual(tokenizeTopic("Why the habit beats motivation every morning"), [
    "habit",
    "beats",
    "motivation",
    "every",
    "morning",
  ]);
});

test("selectRelatedCatalogVideos stays silent when overlap is weak", () => {
  const cards = selectRelatedCatalogVideos("Habit stacks for mornings", [
    {
      youtubeVideoId: "aaa",
      title: "Chess blitz stream highlights",
      viewCount: 1000,
    },
  ]);
  assert.deepEqual(cards, []);
});

test("selectRelatedCatalogVideos returns evidence-backed opportunity only when supported", () => {
  const cards = selectRelatedCatalogVideos("morning habit motivation", [
    {
      youtubeVideoId: "bbb",
      title: "My morning habit routine",
      viewCount: 100,
      avgViewPercentage: 55,
    },
    {
      youtubeVideoId: "ccc",
      title: "Motivation tips that fail",
      viewCount: 5000,
      avgViewPercentage: 20,
    },
    {
      youtubeVideoId: "ddd",
      title: "Unrelated cooking vlog",
      viewCount: 9000,
    },
  ]);
  assert.ok(cards.length >= 1);
  assert.ok(cards.every((card) => /habit|motivation|morning/i.test(card.title)));
  const withOpp = cards.find((card) => card.opportunity);
  assert.ok(withOpp);
  assert.match(withOpp!.opportunity, /Hold/);
  const weakHold = cards.find((card) => card.title.includes("Motivation"));
  assert.equal(weakHold?.opportunity ?? "", "");
});

import assert from "node:assert/strict";
import test from "node:test";
import { mergeResearch, researchDigest, researchResultSchema } from "./research.ts";
import type { ResearchPack } from "../videos/production-package.ts";

const base: ResearchPack = {
  brief: { what: "Chess in 30 days", audience: "", promise: "Chess in 30 days", angle: "", format: "auto", length: "Auto" },
  relatedVideos: [{ title: "My old chess video", covers: "", opportunity: "", url: "https://youtu.be/abcdefghijk" }],
  usefulMaterial: [],
  ideasAndAngles: [],
  sources: [{ label: "Your link", url: "https://example.com/mine" }],
};

const sources = [
  { n: 1, label: "Chess.com · openings", url: "https://www.chess.com/a", kind: "web" as const },
  { n: 2, label: "Lichess stats", url: "https://lichess.org/b", kind: "web" as const },
  { n: 3, label: "Your file · notes.txt", kind: "file" as const },
];

test("Research merge: cited facts carry real links; uncited stats and quotes are dropped", () => {
  const result = researchResultSchema.parse({
    promise: "Learn a real chess repertoire in 30 days with a full-time job, and the three mistakes that cost me rating points along the way",
    angle: "A working adult's plan, not a prodigy's",
    audience: "Adult beginners rated under 1200",
    summary: ["Most adult improvers stall because they study openings too deep before tactics are automatic."],
    keyPoints: ["Tactics first", "One opening per colour", "Play slow games"],
    facts: [
      { type: "Stat", content: "The Sicilian is played in 25% of 1.e4 games", source: 2 },
      { type: "Stat", content: "90% of beginners lose to tactics", source: null },
      { type: "Fact", content: "Slow games build calculation better than blitz", source: null },
      { type: "Story", content: "My first week I lost twelve games in a row", source: "3" },
    ],
    quotes: [
      { text: "Tactics are 99% of chess", who: "Richard Teichmann", source: 1 },
      { text: "Invented line", who: "Nobody", source: null },
    ],
    viewerQuestions: ["Do I need to memorise openings?"],
    angles: [],
  });
  const pack = mergeResearch(base, result, sources);
  assert.ok(pack.brief.promise.length <= 100);
  assert.equal(pack.brief.audience, "Adult beginners rated under 1200");
  const contents = pack.usefulMaterial.map((item) => item.content);
  assert.ok(contents.includes("The Sicilian is played in 25% of 1.e4 games"));
  assert.ok(!contents.some((c) => c.includes("90% of beginners")), "uncited stat dropped");
  assert.ok(contents.includes("Slow games build calculation better than blitz"), "plain uncited fact kept, labelled");
  assert.ok(!contents.some((c) => c.includes("Invented line")), "uncited quote dropped");
  const stat = pack.usefulMaterial.find((item) => item.type === "Stat");
  assert.equal(stat?.url, "https://lichess.org/b");
  const story = pack.usefulMaterial.find((item) => item.type === "Story");
  assert.equal(story?.source, "Your file · notes.txt");
  assert.equal(story?.url, undefined);
  assert.equal(pack.usefulMaterial.find((item) => item.content.startsWith("Slow"))?.source, "Teal’s background knowledge");
  // Sources: real links only (both web sources are cited here), then the base links.
  assert.deepEqual(pack.sources.map((s) => s.url), ["https://www.chess.com/a", "https://lichess.org/b", "https://example.com/mine"]);
  assert.deepEqual(pack.viewerQuestions, ["Do I need to memorise openings?"]);
});

test("Research digest feeds the promise, points and facts to Thumbnail, Script and Kit", () => {
  const digest = researchDigest({
    ...base,
    brief: { ...base.brief, promise: "A 30-day plan", angle: "Working adult" },
    keyPoints: ["Tactics first"],
    usefulMaterial: [{ type: "Stat", content: "25% of games", source: "Lichess", url: "https://lichess.org/b" }],
  });
  assert.match(digest, /Promise: A 30-day plan/);
  assert.match(digest, /1\. Tactics first/);
  assert.match(digest, /25% of games/);
  assert.match(digest, /My old chess video/);
  assert.equal(researchDigest(null), "");
  // Old research rows without a brief do not break later stages.
  assert.equal(researchDigest({} as ResearchPack), "");
});

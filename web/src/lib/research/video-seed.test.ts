import assert from "node:assert/strict";
import test from "node:test";
import type { ResearchPack } from "../videos/production-package.ts";
import type { TopicResearch } from "./topic-report.ts";
import { mergeSeededResearch, researchPackFromTopicResearch, researchSourceUrls, seededResearch } from "./video-seed.ts";

const report: TopicResearch = {
  topic: "Why did Kodak go bankrupt?",
  overview: "Kodak invented the digital camera, then lost its film business to digital. It filed for bankruptcy in 2012.",
  sections: [{ heading: "Film made Kodak", body: "Kodak sold film, not cameras.\n\nEvery new camera was judged by film sales.", cites: [1] }],
  terms: [],
  timeline: [{ when: "1975", what: "Steve Sasson builds the first digital camera", cite: 2 }],
  facts: [{ text: "Founded in 1888 by George Eastman", stat: false, cite: 1 }],
  stories: [],
  people: [],
  quotes: [{ text: "That's cute, but don't tell anyone.", who: "Kodak management", cite: 2 }],
  latest: [],
  hooks: [{ text: "Kodak invented the thing that killed it", why: "Irony", cite: 2 }],
  myths: [{ myth: "Kodak ignored digital", truth: "It built digital cameras.", cite: null }],
  debates: [],
  questions: ["Did Kodak invent the digital camera?"],
  visuals: [],
  checkFirst: ["Profit shares vary by year"],
  videos: [
    { youtubeId: "abcdefghijk", title: "Why Kodak Failed", url: "https://www.youtube.com/watch?v=abcdefghijk", thumbUrl: "https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg", channel: null, covers: "The bankruptcy", gap: "No Fujifilm", from: "web" },
  ],
  angles: [
    { title: "The camera Kodak buried", pitch: "Told through the 1975 prototype.", promise: "Why Kodak hid its own invention" },
    { title: "Kodak vs Fujifilm", pitch: "Same crisis, opposite endings." },
  ],
  brief: { promise: "How Kodak lost to the camera it invented", angle: "The innovator's dilemma, told as a story", audience: "Business history fans", points: ["Film paid the bills", "The prototype was shelved"] },
  verdict: null,
  sources: [
    { n: 1, title: "Kodak | Britannica", host: "britannica.com", url: "https://www.britannica.com/kodak", kind: "web" },
    { n: 2, title: "Kodak's first digital moment", host: "nytimes.com", url: "https://www.nytimes.com/sasson", kind: "web" },
    { n: 3, title: "Your notes", host: "you", kind: "notes" },
  ],
  coverage: { web: true, searches: 3, model: true, asOf: "2026-10-08T10:00:00.000Z" },
};

const origin = { tool: "research" as const, sessionId: "s1", runId: "r1" };

test("Research → Video: Teal's brief, sourced material with real links, questions, videos and checks", () => {
  const pack = researchPackFromTopicResearch(report, { format: "long", length: "8–10 min", origin });
  assert.deepEqual(pack.brief, {
    what: "Why did Kodak go bankrupt?",
    audience: "Business history fans",
    promise: "How Kodak lost to the camera it invented",
    angle: "The innovator's dilemma, told as a story",
    format: "long",
    length: "8–10 min",
  });
  assert.deepEqual(pack.keyPoints, ["Film paid the bills", "The prototype was shelved"]);
  assert.deepEqual(
    pack.usefulMaterial.map((item) => [item.type, item.source, item.url ?? null]),
    [
      ["Fact", "Kodak's first digital moment", "https://www.nytimes.com/sasson"],
      ["Fact", "Kodak | Britannica", "https://www.britannica.com/kodak"],
      ["Quote", "Kodak's first digital moment", "https://www.nytimes.com/sasson"],
      ["Counterpoint", "Teal’s background knowledge", null],
      ["Fact", "Kodak's first digital moment", "https://www.nytimes.com/sasson"],
    ],
  );
  assert.equal(pack.summary?.[1], "Film made Kodak. Kodak sold film, not cameras. Every new camera was judged by film sales.");
  assert.deepEqual(pack.viewerQuestions, ["Did Kodak invent the digital camera?"]);
  assert.deepEqual(pack.relatedVideos.map((card) => [card.title, card.opportunity]), [["Why Kodak Failed", "No Fujifilm"]]);
  assert.deepEqual(pack.sources.map((row) => row.url), ["https://www.britannica.com/kodak", "https://www.nytimes.com/sasson"]);
  assert.deepEqual(pack.risks, ["Profit shares vary by year"]);
  assert.deepEqual(pack.origin, origin);
  assert.equal(pack.ideasAndAngles.length, 2);
});

test("Research → Video on one angle: that angle's promise and pitch, the other angles kept as ideas", () => {
  const pack = researchPackFromTopicResearch(report, { format: "auto", length: "Auto", angleIndex: 0 });
  assert.equal(pack.brief.promise, "Why Kodak hid its own invention");
  assert.equal(pack.brief.angle, "Told through the 1975 prototype.");
  assert.deepEqual(pack.keyPoints, [], "Teal's points belong to its own brief, not to this angle");
  assert.deepEqual(pack.ideasAndAngles, ["Kodak vs Fujifilm — Same crisis, opposite endings."]);
  const noPromise = researchPackFromTopicResearch(report, { format: "auto", length: "Auto", angleIndex: 1 });
  assert.equal(noPromise.brief.promise, "Kodak vs Fujifilm", "an angle with no promise uses its title");
});

test("Research → Video without a brief falls back to the first angle's promise", () => {
  const pack = researchPackFromTopicResearch({ ...report, brief: undefined }, { format: "auto", length: "Auto" });
  assert.equal(pack.brief.promise, "Why Kodak hid its own invention");
  assert.equal(pack.brief.angle, "");
});

test("Only a Research-tool pack counts as seeded; Produce adds its own videos and links", () => {
  const seed = researchPackFromTopicResearch(report, { format: "auto", length: "Auto", origin });
  assert.equal(seededResearch(seed), seed);
  assert.equal(seededResearch({ ...seed, origin: undefined }), null);
  assert.equal(seededResearch(null), null);
  assert.equal(seededResearch([seed]), null);

  const base: ResearchPack = {
    brief: { what: "Kodak", audience: "", promise: "Kodak", angle: "", format: "long", length: "8–10 min" },
    relatedVideos: [
      { title: "My Kodak video", covers: "", opportunity: "", url: "https://youtu.be/mine1234567" },
      { title: "Why Kodak Failed", covers: "", opportunity: "", url: "https://www.youtube.com/watch?v=abcdefghijk" },
    ],
    usefulMaterial: [],
    ideasAndAngles: [],
    sources: [{ label: "Your link", url: "https://example.com/mine" }, { label: "Kodak | Britannica", url: "https://www.britannica.com/kodak" }],
  };
  const merged = mergeSeededResearch(seed, base);
  assert.equal(merged.brief.promise, seed.brief.promise);
  assert.equal(merged.brief.format, "long");
  assert.equal(merged.brief.length, "8–10 min");
  assert.deepEqual(merged.relatedVideos.map((card) => card.title), ["Why Kodak Failed", "My Kodak video"]);
  assert.deepEqual(merged.sources.map((row) => row.url), [
    "https://www.britannica.com/kodak",
    "https://www.nytimes.com/sasson",
    "https://example.com/mine",
  ]);
  assert.deepEqual(merged.origin, origin);
});

test("Kit sources are the research's web links", () => {
  assert.deepEqual(researchSourceUrls(report), ["https://www.britannica.com/kodak", "https://www.nytimes.com/sasson"]);
});

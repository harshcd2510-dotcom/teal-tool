import assert from "node:assert/strict";
import test from "node:test";
import type { RetrievedLibraryHit } from "../reference-library/types.ts";
import {
  buildTopicResearch,
  dropUncitedStats,
  learnResultSchema,
  lensResultSchema,
  libraryVideoSeeds,
  numberResearchSources,
  researchHasContent,
  researchNotesForVideo,
  researchReportText,
  topicResearchPayload,
  videoCandidates,
  webVideoSeeds,
} from "./topic-report.ts";
import type { WebCitation } from "./web-citations.ts";

const now = new Date("2026-10-08T10:00:00Z");

const citations: WebCitation[] = [
  { url: "https://www.britannica.com/kodak", title: "Kodak | History", snippet: "Founded in 1888 by George Eastman." },
  { url: "https://hbr.org/kodak-digital", title: "Kodak's digital miss", snippet: "Steve Sasson built the first digital camera in 1975." },
  { url: "https://www.youtube.com/watch?v=abcdefghijk", title: "Why Kodak Failed - YouTube", snippet: "A documentary on Kodak." },
  { url: "https://hbr.org/kodak-digital", title: "Duplicate", snippet: "" },
];

function hit(overrides: Partial<RetrievedLibraryHit>): RetrievedLibraryHit {
  return {
    itemId: null,
    youtubeId: "zyxwvutsrqp",
    kind: "discovered_video",
    title: "Kodak: the company that invented its own killer",
    notes: null,
    channelTitle: "Some Channel",
    url: "https://www.youtube.com/watch?v=zyxwvutsrqp",
    thumbUrl: "https://i.ytimg.com/vi/zyxwvutsrqp/hqdefault.jpg",
    publishedAt: null,
    durationS: null,
    viewCount: null,
    source: "discovered",
    evidenceClass: "reference",
    ...overrides,
  } as RetrievedLibraryHit;
}

test("Research sources: web pages numbered once, YouTube pages kept out, then the link and notes", () => {
  const sources = numberResearchSources({
    citations,
    sourceUrl: "https://example.com/my-article",
    notes: "I want to know if Kodak really invented the digital camera first.",
  });
  assert.deepEqual(
    sources.map((row) => [row.n, row.kind, row.host]),
    [
      [1, "web", "britannica.com"],
      [2, "web", "hbr.org"],
      [3, "link", "example.com"],
      [4, "notes", "you"],
    ],
  );
});

test("Existing videos: YouTube search results and Library matches; unrelated Library uploads left out", () => {
  const web = webVideoSeeds(citations, "https://youtu.be/AAAAAAAAAAA");
  assert.deepEqual(
    web.map((row) => [row.from, row.youtubeId, row.title]),
    [
      ["link", "AAAAAAAAAAA", "Your link"],
      ["web", "abcdefghijk", "Why Kodak Failed"],
    ],
  );
  const library = libraryVideoSeeds({
    topic: "Why did Kodak go bankrupt?",
    hits: [
      hit({}),
      hit({ youtubeId: "mine1234567", title: "My take on Kodak", channelTitle: "My Channel" }),
      // The context pick falls back to newest uploads when nothing matches: not research.
      hit({ youtubeId: "unrelated12", title: "10 chess openings you must know" }),
      hit({ youtubeId: null, kind: "channel", title: "Kodak fan channel" }),
    ],
    ownChannelTitles: ["My Channel"],
  });
  assert.deepEqual(
    library.map((row) => [row.from, row.youtubeId]),
    [
      ["library", "zyxwvutsrqp"],
      ["yours", "mine1234567"],
    ],
  );
  const all = videoCandidates({ library, web });
  assert.deepEqual(
    all.map((row) => [row.ref, row.from]),
    [
      ["V1", "link"],
      ["V2", "yours"],
      ["V3", "library"],
      ["V4", "web"],
    ],
  );
});

test("Research merge: numbers, dates, quotes and hooks need a source we hold", () => {
  const sources = numberResearchSources({ citations });
  const learn = learnResultSchema.parse({
    overview: "Kodak invented the digital camera in 1975, then lost its business to it.",
    sections: [
      { heading: "How film made Kodak rich", body: "Kodak sold film, not cameras. Film made up 70% of its profit.", sources: [1] },
      { heading: "The camera it buried", body: "An engineer built a digital camera. Executives worried it would cannibalise film. Digital took 90% of the market.", sources: [] },
      { heading: "Uncited and short", body: "It grew 80% a year.", sources: [] },
    ],
    facts: [
      { text: "Founded in 1888 by George Eastman", kind: "Fact", source: 1 },
      { text: "Kodak had 145,000 employees at its peak", kind: "Stat", source: null },
      { text: "Kodak's slogan was 'You press the button, we do the rest'", kind: "Fact", source: null },
      { text: "A source the search never returned", kind: "Stat", source: 9 },
    ],
    timeline: [
      { when: "1975", what: "Steve Sasson builds the first digital camera", source: 2 },
      { when: "2012", what: "Kodak files for bankruptcy", source: null },
    ],
    quotes: [
      { text: "“That's cute, but don't tell anyone.”", who: "Kodak management, per Sasson", source: "2" },
      { text: "Made-up line", who: "Someone", source: null },
    ],
    latest: [{ when: "2026", what: "Kodak pivots to pharmaceuticals", source: null }],
  });
  const lens = lensResultSchema.parse({
    hooks: [
      { text: "Kodak invented the thing that killed it", why: "Irony", source: 2 },
      { text: "Uncited surprising fact", why: "", source: null },
    ],
    myths: [{ myth: "Kodak ignored digital", truth: "Kodak invested $5 billion in digital. It built cameras.", source: null }],
    debates: [
      { question: "Was it inevitable?", sides: [{ side: "Yes", case: "Film collapse was unstoppable." }, { side: "No", case: "Fujifilm survived by pivoting." }], source: null },
      { question: "One-sided", sides: [{ side: "Only", case: "Just one view here." }], source: null },
    ],
    questions: ["Did Kodak really invent the digital camera?"],
    videos: [{ ref: "V1", covers: "The bankruptcy story", gap: "Skips the Fujifilm comparison" }, { ref: "V9", covers: "", gap: "" }],
    angles: [
      { title: "The camera Kodak buried", pitch: "The 1975 prototype and the meeting that shelved it." },
      { title: "This will get 2M views", pitch: "Guaranteed to go viral." },
    ],
    verdict: {
      call: "sharpen",
      headline: "Strong story, crowded topic: lead with the 1975 prototype.",
      for: ["A clear villain and an ironic twist", "Views will explode"],
      against: ["Several big channels covered the bankruptcy", "The market is worth $40 billion"],
    },
  });
  const videos = videoCandidates({ library: [], web: webVideoSeeds(citations) });
  const report = buildTopicResearch({ topic: "Why did Kodak go bankrupt?", sources, videos, learn, lens, facets: [], searches: 3, now });

  assert.deepEqual(report.sections.map((row) => row.heading), ["How film made Kodak rich", "The camera it buried"]);
  assert.match(report.sections[0]!.body, /70%/, "a cited section keeps its numbers");
  assert.doesNotMatch(report.sections[1]!.body, /90%/, "an uncited section loses the statistic");
  assert.match(report.sections[1]!.body, /cannibalise film/, "…and keeps the explanation");
  assert.deepEqual(
    report.facts.map((row) => [row.text.slice(0, 20), row.cite]),
    [
      ["Founded in 1888 by G", 1],
      ["Kodak's slogan was '", null],
    ],
  );
  assert.deepEqual(report.timeline.map((row) => row.when), ["1975"]);
  assert.deepEqual(report.quotes.map((row) => [row.text, row.cite]), [["That's cute, but don't tell anyone.", 2]]);
  assert.equal(report.latest.length, 0, "news without a source is dropped");
  assert.deepEqual(report.hooks.map((row) => row.cite), [2]);
  assert.equal(report.myths[0]!.truth, "It built cameras.", "an uncited truth loses its dollar figure");
  assert.deepEqual(report.debates.map((row) => row.question), ["Was it inevitable?"]);
  assert.deepEqual(report.videos.map((row) => [row.youtubeId, row.gap]), [["abcdefghijk", "Skips the Fujifilm comparison"]], "V9 is not a candidate");
  assert.deepEqual(report.angles.map((row) => row.title), ["The camera Kodak buried"]);
  assert.deepEqual(report.verdict, {
    call: "sharpen",
    headline: "Strong story, crowded topic: lead with the 1975 prototype.",
    for: ["A clear villain and an ironic twist"],
    against: ["Several big channels covered the bankruptcy"],
  });
  assert.equal(report.coverage.web, true);
  assert.equal(report.coverage.model, true);
  assert.ok(report.sources.every((row) => !("snippet" in row)), "snippets never reach the page");
});

test("Research merge: only the videos the model judged relevant are shown", () => {
  const videos = videoCandidates({
    library: libraryVideoSeeds({ topic: "Kodak bankruptcy", hits: [hit({})], ownChannelTitles: [] }),
    web: webVideoSeeds(citations),
  });
  const lens = lensResultSchema.parse({ videos: [{ ref: "v2", covers: "A documentary on Kodak", gap: "" }], questions: ["Why?"] });
  const report = buildTopicResearch({ topic: "Kodak bankruptcy", sources: [], videos, learn: null, lens, facets: [], searches: 1, now });
  assert.deepEqual(report.videos.map((row) => [row.youtubeId, row.from, row.covers]), [["abcdefghijk", "web", "A documentary on Kodak"]]);

  const unjudged = buildTopicResearch({ topic: "Kodak bankruptcy", sources: [], videos, learn: null, lens: null, facets: [], searches: 1, now });
  assert.deepEqual(unjudged.videos.map((row) => row.from), ["library"], "without a model, web results are not shown unjudged");
});

test("Research merge: with no research model, the search notes are the full picture", () => {
  const sources = numberResearchSources({ citations });
  const report = buildTopicResearch({
    topic: "Kodak",
    sources,
    videos: [],
    learn: null,
    lens: null,
    facets: [{ heading: "The topic", notes: "Kodak was founded in 1888 and filed for bankruptcy in 2012 after film sales collapsed.", cites: [1, 2, 7] }],
    searches: 3,
    now,
  });
  assert.equal(report.coverage.model, false);
  assert.deepEqual(report.sections, [
    { heading: "The topic", body: "Kodak was founded in 1888 and filed for bankruptcy in 2012 after film sales collapsed.", cites: [1, 2] },
  ]);
  assert.equal(researchHasContent(report), true);
});

test("Research merge: nothing ran → an empty report the page can explain", () => {
  const report = buildTopicResearch({ topic: "Kodak", sources: [], videos: [], learn: null, lens: null, facets: [], searches: 0, now });
  assert.equal(researchHasContent(report), false);
  assert.deepEqual(report.coverage, { web: false, searches: 0, model: false, asOf: now.toISOString() });
});

test("Research schemas: a row missing an optional field is kept, not dropped", () => {
  const lens = lensResultSchema.parse({
    hooks: [{ text: "Kodak invented the thing that killed it", source: 1 }],
    videos: [{ ref: "V1", covers: "The bankruptcy" }],
    angles: [{ title: "The camera Kodak buried", pitch: "Told through the 1975 prototype." }],
    brief: { promise: "How Kodak lost to its own invention" },
  });
  assert.deepEqual(lens.hooks.map((row) => row.why), [""]);
  assert.deepEqual(lens.videos.map((row) => [row.ref, row.gap]), [["V1", ""]]);
  assert.deepEqual(lens.angles.map((row) => row.promise), [""]);
  assert.deepEqual(lens.brief, { promise: "How Kodak lost to its own invention", angle: "", audience: "", points: [] });
});

test("Research schemas: an empty model answer is a failed answer", () => {
  assert.equal(learnResultSchema.safeParse({}).success, false);
  assert.equal(lensResultSchema.safeParse({}).success, false);
  assert.equal(lensResultSchema.safeParse({ verdict: { call: "make", headline: "Go for it now." } }).success, true);
});

test("dropUncitedStats keeps years and explanation, drops percentages, money and big quantities", () => {
  assert.equal(
    dropUncitedStats("Kodak was founded in 1888. Film was 70% of profit. It spent $5 billion. Executives feared change.\n\nIt sold 2 million cameras. Then it fell."),
    "Kodak was founded in 1888. Executives feared change.\n\nThen it fell.",
  );
});

test("Research text and Produce notes carry the sources", () => {
  const sources = numberResearchSources({ citations });
  const learn = learnResultSchema.parse({
    overview: "Kodak invented the digital camera, then lost to it.",
    facts: [{ text: "Founded in 1888 by George Eastman", kind: "Fact", source: 1 }],
  });
  const lens = lensResultSchema.parse({ questions: ["Did Kodak invent the digital camera?"] });
  const report = buildTopicResearch({ topic: "Kodak", sources, videos: [], learn, lens, facets: [], searches: 2, now });
  const text = researchReportText(report);
  assert.match(text, /Founded in 1888 by George Eastman \[1\]/);
  assert.match(text, /\[1\] Kodak \| History https:\/\/www\.britannica\.com\/kodak/);
  const notes = researchNotesForVideo(report);
  assert.match(notes, /Founded in 1888 by George Eastman \(britannica\.com\)/);
  assert.match(notes, /Did Kodak invent the digital camera\?/);
});

test("Research payload numbers sources and lists existing videos by ref, never by URL", () => {
  const sources = numberResearchSources({ citations });
  const videos = videoCandidates({ library: [], web: webVideoSeeds(citations) });
  const payload = topicResearchPayload({
    topic: "Kodak",
    today: "2026-10-08",
    sources,
    facets: [{ heading: "The topic", notes: "Notes here.", cites: [1] }],
    videos,
    channelNote: "A business history channel.",
  });
  assert.match(payload, /\[1\] Kodak \| History \(britannica\.com\)/);
  assert.match(payload, /\[V1\] Why Kodak Failed — found on the web/);
  assert.doesNotMatch(payload, /youtube\.com\/watch/);
  assert.match(payload, /The creator's channel:\nA business history channel\./);
});

test("Research merge: the video brief keeps a one-line promise and drops uncited statistics and forecasts", () => {
  const lens = lensResultSchema.parse({
    brief: {
      promise: "How Kodak lost to the camera it invented, and what every market leader can learn from the way it happened",
      angle: "The innovator's dilemma, told as a story",
      audience: "Business history fans",
      points: ["Film paid the bills", "Film was 70% of profit", "The prototype was shelved"],
    },
    angles: [{ title: "The camera Kodak buried", pitch: "Told through the 1975 prototype.", promise: "Why Kodak hid its own invention" }],
  });
  const report = buildTopicResearch({ topic: "Kodak", sources: [], videos: [], learn: null, lens, facets: [], searches: 3, now });
  assert.ok(report.brief);
  assert.ok(report.brief.promise.length <= 100);
  assert.match(report.brief.promise, /^How Kodak lost to the camera it invented/);
  assert.deepEqual(report.brief.points, ["Film paid the bills", "The prototype was shelved"]);
  assert.equal(report.angles[0]?.promise, "Why Kodak hid its own invention");

  const forecast = lensResultSchema.parse({ brief: { promise: "This video will go viral", angle: "", audience: "", points: [] } });
  assert.equal(buildTopicResearch({ topic: "Kodak", sources: [], videos: [], learn: null, lens: forecast, facets: [], searches: 1, now }).brief, null);
});

import assert from "node:assert/strict";
import test, { before, beforeEach, mock } from "node:test";
import { UsageLimitError } from "@/lib/metering/errors";
import type { WebCitation } from "@/lib/research/web-citations";

type Search = { query: string; system?: string };
type ModelCall = { schemaName: string; user: string; task: string };

let searches: Search[] = [];
let calls: ModelCall[] = [];
let searchError: unknown = null;
let modelAnswers: Record<string, unknown> = {};
let topicResearchEngine: typeof import("./topic-research.ts").topicResearchEngine;

const web = (url: string, title: string): WebCitation => ({ url, title, snippet: `${title} snippet` });

before(async () => {
  mock.module("@/lib/research/web-search", {
    namedExports: {
      webResearch: async (query: string, options: { system?: string } = {}) => {
        searches.push({ query, system: options.system });
        if (searchError) throw searchError;
        if (query.startsWith("YouTube videos about")) {
          return {
            notes: "Why Kodak Failed by Business Casual covers the bankruptcy.",
            citations: [web("https://www.youtube.com/watch?v=BBBBBBBBBBB", "Why Kodak Failed - YouTube"), web("https://someblog.com/best-videos", "Best videos")],
          };
        }
        if (query.includes("controversy")) {
          return { notes: "Some say Kodak saw digital coming and chose film.", citations: [web("https://hbr.org/kodak", "HBR on Kodak")] };
        }
        return {
          notes: "Kodak was founded in 1888 by George Eastman in Rochester, New York.",
          citations: [web("https://www.britannica.com/kodak", "Kodak | Britannica"), web("https://youtu.be/AAAAAAAAAAA", "Kodak documentary")],
        };
      },
    },
  });
  mock.module("@/lib/llm", {
    namedExports: {
      llmConfigured: () => true,
      completeJson: async (input: ModelCall) => {
        calls.push({ schemaName: input.schemaName, user: input.user, task: input.task });
        return modelAnswers[input.schemaName] ?? null;
      },
    },
  });
  ({ topicResearchEngine } = await import("./topic-research.ts"));
});

beforeEach(() => {
  searches = [];
  calls = [];
  searchError = null;
  modelAnswers = {};
});

const base = {
  topic: "Why did Kodak go bankrupt?",
  channelNote: "A business history channel.",
  now: new Date("2026-10-08T10:00:00Z"),
};

test("Research tool: three focused searches, then a topic call and a video-lens call", async () => {
  modelAnswers = {
    topicResearchLearn: {
      overview: "Kodak invented the digital camera, then lost its film business to digital.",
      sections: [{ heading: "Film made Kodak", body: "Kodak sold film, not cameras, for a century after its founding.", sources: [1] }],
    },
    topicResearchLens: {
      questions: ["Did Kodak invent the digital camera?"],
      videos: [{ ref: "V2", covers: "The bankruptcy", gap: "No Fujifilm comparison" }],
      verdict: { call: "make", headline: "A strong story with a clear twist.", for: ["Clear irony"], against: [] },
    },
  };
  const report = await topicResearchEngine(base);

  assert.equal(searches.length, 3);
  assert.ok(searches.some((row) => row.query.includes("2026")), "the news search asks for this year");
  assert.ok(searches.every((row) => row.system && row.system.length > 50), "every search has its own focus");

  // Text sources: the two topic searches only; YouTube pages and the YouTube search's other pages stay out.
  assert.deepEqual(
    report.sources.map((row) => [row.n, row.host]),
    [
      [1, "britannica.com"],
      [2, "hbr.org"],
    ],
  );
  assert.deepEqual(calls.map((row) => [row.schemaName, row.task]).sort(), [
    ["topicResearchLearn", "research"],
    ["topicResearchLens", "research"],
  ]);
  const learn = calls.find((row) => row.schemaName === "topicResearchLearn")!;
  const lens = calls.find((row) => row.schemaName === "topicResearchLens")!;
  assert.doesNotMatch(learn.user, /business history channel/, "the topic call does not need the channel");
  assert.doesNotMatch(learn.user, /Existing YouTube videos/);
  assert.match(lens.user, /business history channel/);
  assert.match(lens.user, /\[V1\] Kodak documentary/);
  assert.match(lens.user, /\[V2\] Why Kodak Failed/);
  assert.match(lens.user, /What the YouTube search found:\nWhy Kodak Failed by Business Casual/);

  assert.equal(report.overview, "Kodak invented the digital camera, then lost its film business to digital.");
  assert.deepEqual(report.sections[0]!.cites, [1]);
  assert.deepEqual(report.videos.map((row) => [row.youtubeId, row.gap]), [["BBBBBBBBBBB", "No Fujifilm comparison"]]);
  assert.equal(report.verdict?.call, "make");
  assert.deepEqual(report.coverage, { web: true, searches: 3, model: true, asOf: "2026-10-08T10:00:00.000Z" });
});

test("Research tool: a used-up usage pool stops the run instead of returning thin research", async () => {
  searchError = new UsageLimitError("day", new Date("2026-10-09T00:00:00Z"));
  await assert.rejects(() => topicResearchEngine(base), (error: unknown) => error instanceof UsageLimitError);
});

test("Research tool: no model answer still shows the search notes with their sources", async () => {
  const report = await topicResearchEngine(base);
  assert.equal(report.coverage.model, false);
  assert.deepEqual(
    report.sections.map((row) => [row.heading, row.cites]),
    [
      ["The topic", [1]],
      ["News, debates and myths", [2]],
    ],
  );
  assert.equal(report.videos.length, 0, "unjudged web videos are not shown");
});

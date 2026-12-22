import assert from "node:assert/strict";
import test from "node:test";
import { libraryAskPrompt } from "./ask.ts";
import { formatLibraryAskAnswer } from "./retrieve.ts";

const hit = {
  itemId: null, youtubeId: "v1", kind: "discovered_video" as const, title: "Chess tricks", notes: null, channelTitle: "GothamChess",
  url: "https://www.youtube.com/watch?v=v1", thumbUrl: null, publishedAt: new Date("2026-09-20"), durationS: 700, viewCount: 900000,
  source: "discovered" as const, evidenceClass: "reference" as const, readingLabel: "12× usual",
};

test("RL39 Ask prompt lists hits with readings and asks for warm Markdown", () => {
  const p = libraryAskPrompt({ collectionName: "Chess", query: "what's working?", hits: [hit] });
  assert.match(p.user, /Chess tricks · GothamChess · 12× usual/);
  assert.match(p.user, /what's working\?/);
  assert.match(p.system, /Markdown/);
});

test("RL39 fallback answer has no guardrail copy", () => {
  const text = formatLibraryAskAnswer({ collectionName: "Chess", query: "", retrieved: [hit], availableCount: 40 });
  assert.doesNotMatch(text, /Never owned|Channel Brain|not the whole Library|subset|cache-only|CTR/i);
  assert.match(text, /Chess tricks/);
});

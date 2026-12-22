import assert from "node:assert/strict";
import test, { before, mock } from "node:test";
import type { EngineContext, SectionDraft } from "./types.ts";

type Call = { system: string; user: string; schemaName: string; keepPhrases?: readonly string[] };
const calls: Call[] = [];
let respond: (call: Call) => unknown = () => null;

let scriptEngine: typeof import("./script.ts").scriptEngine;
let voicePass: typeof import("./script.ts").voicePass;
let fallbackSections: typeof import("./fallback.ts").fallbackSections;

before(async () => {
  mock.module("@/lib/llm", {
    namedExports: {
      llmConfigured: () => true,
      completeJson: async (input: Call) => {
        calls.push(input);
        return respond(input);
      },
    },
  });
  ({ scriptEngine, voicePass } = await import("./script.ts"));
  ({ fallbackSections } = await import("./fallback.ts"));
});

const VOICE = { block: "CREATOR VOICE: talk like Riya. Phrases: \"chalo shuru karte hain\"", keepPhrases: ["chalo shuru karte hain"] };

function ctx(extra: Partial<EngineContext> = {}): EngineContext {
  return {
    topic: "Why most budgets fail",
    kind: "next",
    brain: { packaging: {}, content: {}, structure: {}, creator: {}, ready: false },
    identity: { refs: [] },
    ...extra,
  };
}

function draft(base: EngineContext): SectionDraft[] {
  return fallbackSections(base).map((section) => ({
    ...section,
    fullScript: `${section.fullScript} Budgets fail when the number is vague and nobody checks it weekly.`,
  }));
}

test("the voice block reaches the script prompt, last, with the creator's phrases protected", async () => {
  calls.length = 0;
  const base = ctx({ voice: VOICE });
  respond = () => ({ sections: draft(base) });
  const sections = await scriptEngine(base);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].system.trimEnd().endsWith(VOICE.block));
  assert.deepEqual(calls[0].keepPhrases, VOICE.keepPhrases);
  assert.equal(sections.length, draft(base).length);
});

test("no voice: the prompt is unchanged and there is no second pass", async () => {
  calls.length = 0;
  const base = ctx({ voicePolish: true });
  respond = () => ({ sections: draft(base) });
  await scriptEngine(base);
  assert.equal(calls.length, 1);
  assert.ok(!calls[0].system.includes("CREATOR VOICE"));
});

test("Best voice pass rewrites spoken lines and keeps timing, titles and cues", async () => {
  calls.length = 0;
  const base = ctx({ voice: VOICE, voicePolish: true });
  const first = draft(base);
  respond = (call) =>
    call.schemaName === "voicePass"
      ? {
          sections: first.map((section) => ({
            idx: section.idx,
            talkingPoints: section.talkingPoints,
            fullScript: `Chalo shuru karte hain. ${section.fullScript}`,
          })),
        }
      : { sections: first };
  const sections = await scriptEngine(base);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].schemaName, "voicePass");
  for (const [index, section] of sections.entries()) {
    assert.match(section.fullScript, /^Chalo shuru karte hain\./);
    assert.equal(section.startLabel, first[index].startLabel);
    assert.equal(section.estS, first[index].estS);
    assert.equal(section.visualCue, first[index].visualCue);
    assert.equal(section.title, first[index].title);
  }
});

test("Best voice pass that shrinks the script is thrown away", async () => {
  const base = ctx({ voice: VOICE });
  const first = draft(base);
  respond = () => ({
    sections: first.map((section) => ({ idx: section.idx, talkingPoints: "x", fullScript: "Short." })),
  });
  assert.deepEqual(await voicePass(base, first), first);
});

test("Best voice pass that drops a section is thrown away", async () => {
  const base = ctx({ voice: VOICE });
  const first = draft(base);
  respond = () => ({
    sections: first.slice(1).map((section) => ({ idx: section.idx, talkingPoints: section.talkingPoints, fullScript: section.fullScript })),
  });
  assert.deepEqual(await voicePass(base, first), first);
});

test("Best voice pass only rewrites spoken lines: talking points stay, and the prompt asks for no new content", async () => {
  calls.length = 0;
  const base = ctx({ voice: VOICE });
  const first = draft(base);
  respond = () => ({
    sections: first.map((section) => ({
      idx: section.idx,
      talkingPoints: "The model tried to rewrite these.",
      fullScript: `Dekho, ${section.fullScript}`,
    })),
  });
  const sections = await voicePass(base, first);
  assert.equal(calls.length, 1);
  assert.match(calls[0].system, /Change how it is said, not what is said/);
  assert.match(calls[0].system, /Add no claims, numbers or quotes/);
  assert.ok(calls[0].system.trimEnd().endsWith(VOICE.block), "the voice block still comes last");
  assert.doesNotMatch(calls[0].user, /talkingPoints/, "talking points are not sent to be rewritten");
  for (const [index, section] of sections.entries()) {
    assert.equal(section.talkingPoints, first[index].talkingPoints);
    assert.match(section.fullScript, /^Dekho, /);
  }
});

test("Best voice pass that brings in a new number is thrown away", async () => {
  const base = ctx({ voice: VOICE });
  const first = draft(base);
  respond = () => ({
    sections: first.map((section, index) => ({
      idx: section.idx,
      fullScript: index === 1 ? `${section.fullScript.replace(/\.$/, "")}, aur 73% log yahi karte hain.` : section.fullScript,
    })),
  });
  assert.deepEqual(await voicePass(base, first), first);
});

test("Best voice pass that guts one section while padding another is thrown away", async () => {
  const base = ctx({ voice: VOICE });
  const first = draft(base).map((section) => ({ ...section, fullScript: `${section.fullScript} ${"Simple hai, bas yahi karna hai. ".repeat(4)}` }));
  respond = () => ({
    sections: first.map((section, index) => ({
      idx: section.idx,
      fullScript: index === 1 ? "Bas." : index === 2 ? `${section.fullScript} ${first[1].fullScript}` : section.fullScript,
    })),
  });
  assert.deepEqual(await voicePass(base, first), first);
});

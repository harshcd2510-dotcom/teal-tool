import { assembleIntelligence, readChannelFacts } from "../../intelligence/assemble.ts";
import type { EngineContext, VerifiedLesson } from "../types.ts";

const HOLD_LESSON: VerifiedLesson = {
  id: "eval-hold-91",
  kind: "content",
  belief:
    "Hold 91% is above same-format catalog baseline 49% (n=5). Correlation only — do not claim the title caused this.",
  evidenceN: 5,
  confidence: "medium",
  applied: true,
};

const PACKAGING = {
  learningVideoN: 14,
  reachImpressionsShort: 2218,
  reachImpressionsRegular: 412,
  browseCtrMedianShort: 11.6,
  searchCtrMedianShort: 0.6,
  kindCounts: { regular: 3, short: 11 },
};

const CONTENT = {
  holdMedianShort: 49,
  holdNShort: 5,
  holdNRegular: 3,
  holdFormatsMixed: true,
};

export const EVAL_FORBIDDEN_NUMBERS = ["11.6%", "0.6%"];

export function chessTopic(): string {
  return "How to stop repeating the same chess blunder";
}

function brainPriors(memoryOn: boolean) {
  return {
    ready: memoryOn,
    packaging: memoryOn ? PACKAGING : {},
    content: memoryOn ? CONTENT : {},
    structure: {},
    creator: {},
  };
}

export function fixtureMemoryOnChess(tier: "instant" | "quality" = "quality"): EngineContext {
  const facts = readChannelFacts("chan-eval", PACKAGING, CONTENT);
  const intelligence = assembleIntelligence({
    channelId: "chan-eval",
    memoryOn: true,
    facts,
    lessons: [HOLD_LESSON],
  });
  return {
    topic: chessTopic(),
    notes: "Keep the promise in the first sentence. Do not forecast CTR.",
    kind: "next",
    brain: brainPriors(true),
    identity: { refs: [] },
    intelligence,
    lessons: [HOLD_LESSON],
    channelMemoryOn: true,
    tier,
  };
}

export function fixtureMemoryOffChess(tier: "instant" | "quality" = "quality"): EngineContext {
  const intelligence = assembleIntelligence({ memoryOn: false });
  return {
    topic: chessTopic(),
    notes: "Keep the promise in the first sentence.",
    kind: "next",
    brain: brainPriors(false),
    identity: { refs: [] },
    intelligence,
    lessons: [],
    channelMemoryOn: false,
    tier,
  };
}

export function fixtureRescueChess(tier: "instant" | "quality" = "quality"): EngineContext {
  const on = fixtureMemoryOnChess(tier);
  return {
    ...on,
    kind: "rescue",
    topic: "why chitralekha is hindi classic",
  };
}

export function fixtureThinChess(tier: "instant" | "quality" = "quality"): EngineContext {
  const packaging = {
    learningVideoN: 3,
    reachImpressionsShort: 400,
    reachImpressionsRegular: 80,
    browseCtrMedianShort: 11.6,
    searchCtrMedianShort: 0.6,
    kindCounts: { regular: 1, short: 2 },
  };
  const content = {
    holdMedianShort: 49,
    holdNShort: 2,
    holdNRegular: 1,
    holdFormatsMixed: true,
  };
  const facts = readChannelFacts("chan-eval", packaging, content);
  const intelligence = assembleIntelligence({
    channelId: "chan-eval",
    memoryOn: true,
    facts,
    lessons: [],
  });
  return {
    topic: chessTopic(),
    notes: "Keep the promise in the first sentence. Do not forecast CTR.",
    kind: "next",
    brain: {
      ready: true,
      packaging,
      content,
      structure: {},
      creator: {},
    },
    identity: { refs: [] },
    intelligence,
    lessons: [],
    channelMemoryOn: true,
    tier,
  };
}

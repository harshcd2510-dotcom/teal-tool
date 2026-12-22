import assert from "node:assert/strict";
import test from "node:test";
import { engineUserPayload, identityNote } from "./prompt.ts";
import type { BrainPriors, EngineContext, IdentityEnabledState, IdentityInput } from "./types.ts";
import type { IntelligenceBundle, IntelligenceClaim } from "../intelligence/types.ts";

/** Distinctive fixtures so presence/absence in the built prompt is unambiguous. */
const MEMORY_CATALOG_PHRASE = "This channel's learning catalog has 17 videos";
const MEMORY_CTR_PHRASE = "browse CTR 8.6%";
const MEMORY_LEAK_TAG = "MARKER_BRAIN_JSON_SHOULD_NOT_LEAK";
const IDENTITY_PROMISE = "MARKER_ID_PROMISE_ZX9 teach the fork";
const LIBRARY_MARKER = "MARKER_LIB_ATTACH_WV4 pinned endgame";
const LESSON_MARKER = "MARKER_MEM_LESSON_QK7 endgame-fork";

const IDENTITY_ON: IdentityEnabledState = {
  global: true,
  creator: true,
  channel: true,
  thumb: true,
  script: true,
  voice: true,
};

const IDENTITY_OFF: IdentityEnabledState = {
  global: false,
  creator: false,
  channel: false,
  thumb: false,
  script: false,
  voice: false,
};

function readyBrain(): BrainPriors {
  return {
    ready: true,
    packaging: {
      learningVideoN: 17,
      reachImpressions: 50_000,
      browseCtrMedian: 8.64,
      kindCounts: { regular: 17 },
      uniqueTag: MEMORY_LEAK_TAG,
    },
    content: {},
    structure: {},
    creator: {},
  };
}

function identityWithPromise(enabled: IdentityEnabledState): IdentityInput {
  return {
    refs: [{ kind: "front", r2Key: "r2/MARKER_FACE_REF_ZX9" }],
    enabled,
    cards: [
      {
        card: "channel",
        key: "core_promise",
        value: IDENTITY_PROMISE,
        provenance: "creator_set",
        locked: false,
      },
    ],
  };
}

function ctx(partial: Partial<EngineContext>): EngineContext {
  return {
    topic: "How to stop repeating the same chess blunder",
    kind: "next",
    brain: readyBrain(),
    identity: identityWithPromise(IDENTITY_ON),
    channelMemoryOn: true,
    ...partial,
  };
}

test("Memory ON + Identity ON: channel facts and Identity cards both reach the prompt", () => {
  const payload = engineUserPayload(ctx({ channelMemoryOn: true, identity: identityWithPromise(IDENTITY_ON) }));
  assert.match(payload, new RegExp(MEMORY_CATALOG_PHRASE));
  assert.match(payload, new RegExp(MEMORY_CTR_PHRASE.replace("%", "\\%")));
  assert.match(payload, new RegExp(IDENTITY_PROMISE));
  assert.match(payload, /Identity cards \(configured, not Memory, not channel CTR\)/);
  assert.doesNotMatch(payload, /Channel Memory is OFF/);
  assert.doesNotMatch(payload, new RegExp(MEMORY_LEAK_TAG));
});

test("Memory OFF + Identity ON: Identity stays, channel memory does not", () => {
  const payload = engineUserPayload(ctx({ channelMemoryOn: false, identity: identityWithPromise(IDENTITY_ON) }));
  assert.doesNotMatch(payload, new RegExp(MEMORY_CATALOG_PHRASE));
  assert.doesNotMatch(payload, new RegExp(MEMORY_CTR_PHRASE.replace("%", "\\%")));
  assert.match(payload, /Channel Memory is OFF/);
  assert.match(payload, new RegExp(IDENTITY_PROMISE));
  assert.doesNotMatch(payload, new RegExp(MEMORY_LEAK_TAG));
});

test("Memory ON + Identity OFF: channel facts stay, Identity fields do not", () => {
  const payload = engineUserPayload(ctx({ channelMemoryOn: true, identity: identityWithPromise(IDENTITY_OFF) }));
  assert.match(payload, new RegExp(MEMORY_CATALOG_PHRASE));
  assert.match(payload, new RegExp(MEMORY_CTR_PHRASE.replace("%", "\\%")));
  assert.doesNotMatch(payload, new RegExp(IDENTITY_PROMISE));
  assert.doesNotMatch(payload, /MARKER_FACE_REF_ZX9/);
  assert.match(payload, /Identity is off for this Video/);
  assert.doesNotMatch(payload, /face refs/);
});

test("Memory OFF + Identity OFF: neither channel memory nor Identity fields reach the prompt", () => {
  const payload = engineUserPayload(ctx({ channelMemoryOn: false, identity: identityWithPromise(IDENTITY_OFF) }));
  assert.doesNotMatch(payload, new RegExp(MEMORY_CATALOG_PHRASE));
  assert.doesNotMatch(payload, new RegExp(MEMORY_CTR_PHRASE.replace("%", "\\%")));
  assert.doesNotMatch(payload, new RegExp(IDENTITY_PROMISE));
  assert.match(payload, /Channel Memory is OFF/);
  assert.match(payload, /Identity is off for this Video/);
});

test("identityNote OFF omits cards and likeness; ON includes the promise independently of Memory", () => {
  const off = identityNote(identityWithPromise(IDENTITY_OFF));
  assert.equal(
    off,
    "Identity is off for this Video. Do not use Identity cards or likeness. Video Context and general knowledge remain. This is not Memory.",
  );
  assert.doesNotMatch(off, new RegExp(IDENTITY_PROMISE));
  const on = identityNote(identityWithPromise(IDENTITY_ON));
  assert.match(on, new RegExp(IDENTITY_PROMISE));
  assert.match(on, /graphic-only until 3 face refs \(currently 1\)/);
});

test("Library claims in the payload stay scope: reference, not Channel Brain", () => {
  const claim: IntelligenceClaim = {
    id: "reference-hit:pin:item-lib-1",
    kind: "observation",
    scope: "reference",
    topic: "surface",
    text: `Library pin “${LIBRARY_MARKER}”. Public metadata is shared expiring cache only. Never owned Channel Brain evidence.`,
    provenance: { sourceType: "teal_reference", sourceId: "item-lib-1" },
    freshness: "historical_research",
  };
  const intelligence: IntelligenceBundle = {
    channelId: null,
    memoryOn: false,
    claims: [claim],
    unknowns: [],
  };
  const payload = engineUserPayload(
    ctx({
      channelMemoryOn: false,
      intelligence,
      identity: identityWithPromise(IDENTITY_ON),
    }),
  );
  assert.match(payload, new RegExp(LIBRARY_MARKER));
  assert.match(payload, /\[observation\/reference\//);
  assert.match(
    payload,
    /Library claims are attach-only or Ask-retrieved subsets\. Memory ON does not dump the Library\. Reference ≠ channel\./,
  );
  assert.doesNotMatch(payload, new RegExp(MEMORY_CATALOG_PHRASE));
  assert.match(payload, /Channel Memory is OFF/);
});

test("undefined channelMemoryOn is treated as Memory ON when Brain is ready", () => {
  const payload = engineUserPayload(
    ctx({
      channelMemoryOn: undefined,
      identity: identityWithPromise(IDENTITY_OFF),
    }),
  );
  assert.match(payload, new RegExp(MEMORY_CATALOG_PHRASE));
  assert.doesNotMatch(payload, /Channel Memory is OFF/);
});

test(
  "Memory OFF drops ctx.lessons even when intelligence is not pre-assembled",
  () => {
    const payload = engineUserPayload(
      ctx({
        channelMemoryOn: false,
        identity: identityWithPromise(IDENTITY_OFF),
        lessons: [
          {
            id: "lesson-qk7",
            kind: "packaging",
            belief: LESSON_MARKER,
            evidenceN: 8,
            confidence: "high",
            applied: true,
          },
        ],
      }),
    );
    assert.doesNotMatch(payload, new RegExp(LESSON_MARKER));
  },
);

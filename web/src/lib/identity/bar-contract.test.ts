import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fallbackPackages, fallbackSections } from "../engines/fallback.ts";
import { engineUserPayload } from "../engines/prompt.ts";
import { assembleIntelligence, readChannelFacts } from "../intelligence/assemble.ts";
import type { EngineContext } from "../engines/types.ts";

const identityPage = readFileSync(fileURLToPath(new URL("../../app/identity/page.tsx", import.meta.url)), "utf8");
const identityFields = readFileSync(
  fileURLToPath(new URL("../../components/identity-fields.tsx", import.meta.url)),
  "utf8",
);

function packageCtx(partial: Partial<EngineContext>): EngineContext {
  return {
    topic: "How to stop repeating the same chess blunder",
    kind: "next",
    brain: { ready: false, packaging: {}, content: {}, structure: {}, creator: {} },
    identity: { refs: [] },
    channelMemoryOn: false,
    ...partial,
  };
}

test("ID10 Identity page does not render Brain CTR/hold rollups", () => {
  const surface = `${identityPage}\n${identityFields}`;
  assert.doesNotMatch(identityPage, /factsForRollup/);
  assert.doesNotMatch(identityPage, /brainProfiles/);
  assert.doesNotMatch(surface, /Browse CTR/);
  assert.doesNotMatch(surface, /Hold \(combined\)/);
  assert.doesNotMatch(surface, /impression-weighted CTR/i);
  assert.match(surface, /\/analytics/);
});

test("ID1 Identity field editors are not disabled placeholders", () => {
  assert.doesNotMatch(identityFields, /disabled/);
  assert.doesNotMatch(identityFields, /Not configured/);
  assert.doesNotMatch(identityFields, /preference editing aren’t available yet/);
});

test("ID4/ID6 engine payload: Identity ON + Memory OFF keeps promise, omits CTR", () => {
  const facts = readChannelFacts(
    "chan-a",
    { learningVideoN: 20, reachImpressions: 50000, browseCtrMedian: 4.2, kindCounts: { regular: 20 } },
    { holdMedian: 41 },
  );
  const intelligence = assembleIntelligence({ channelId: "chan-a", memoryOn: false, facts });
  const payload = engineUserPayload(
    packageCtx({
      channelMemoryOn: false,
      intelligence,
      identity: {
        refs: [],
        enabled: { global: true, creator: true, channel: true, thumb: true, script: true, voice: true },
        cards: [
          {
            card: "channel",
            key: "core_promise",
            value: "Teach one chess pattern cleanly",
            provenance: "creator_set",
            locked: false,
          },
        ],
      },
    }),
    "package",
  );
  assert.match(payload, /Teach one chess pattern cleanly/);
  assert.doesNotMatch(payload, /4\.2%/);
  assert.doesNotMatch(payload, /holdMedian/);
});

test("ID4 engine payload: Identity OFF omits cards and likeness", () => {
  const payload = engineUserPayload(
    packageCtx({
      identity: {
        refs: [],
        cards: [],
        enabled: { global: false, creator: false, channel: false, thumb: false, script: false, voice: false },
      },
    }),
    "script",
  );
  assert.match(payload, /Identity is off for this Video/);
  assert.doesNotMatch(payload, /core_promise/);
  assert.doesNotMatch(payload, /face refs/);
});

test("ID6 template pack/script reflect Channel promise when Memory is off", () => {
  const ctx = packageCtx({
    identity: {
      refs: [],
      enabled: { global: true, creator: true, channel: true, thumb: true, script: true, voice: true },
      cards: [
        {
          card: "channel",
          key: "core_promise",
          value: "Teach one chess pattern cleanly",
          provenance: "creator_set",
          locked: false,
        },
      ],
    },
  });
  const pack = fallbackPackages(ctx);
  const script = fallbackSections(ctx);
  assert.match(pack[0]?.why ?? "", /Teach one chess pattern cleanly/);
  assert.match(pack[0]?.why ?? "", /not channel CTR/);
  assert.match(script[0]?.talkingPoints ?? "", /Teach one chess pattern cleanly/);
  assert.doesNotMatch(pack.map((item) => item.why).join("\n"), /4\.2%/);
});

test("ID4 template script omits Identity cards when Identity is off", () => {
  const script = fallbackSections(
    packageCtx({
      identity: {
        refs: [],
        cards: [],
        enabled: { global: false, creator: false, channel: false, thumb: false, script: false, voice: false },
      },
    }),
  );
  assert.doesNotMatch(script[0]?.talkingPoints ?? "", /Identity is off|Identity cards|likeness/);
  assert.doesNotMatch(script[0]?.talkingPoints ?? "", /core_promise/);
});

test("ID5 engine payload: thumb subsection off omits thumb style fields", () => {
  const payload = engineUserPayload(
    packageCtx({
      identity: {
        refs: [{ kind: "front", r2Key: "r2/front" }],
        enabled: { global: true, creator: true, channel: true, thumb: false, script: true, voice: true },
        cards: [
          {
            card: "channel",
            key: "core_promise",
            value: "Teach one chess pattern cleanly",
            provenance: "creator_set",
            locked: false,
          },
        ],
      },
    }),
    "thumbnail",
  );
  assert.match(payload, /Teach one chess pattern cleanly/);
  assert.doesNotMatch(payload, /creative_thumb/);
  assert.doesNotMatch(payload, /text_amount/);
});


test("Home never restores Identity from a stale topic draft", () => {
  const composer = readFileSync(fileURLToPath(new URL("../../components/desk-composer.tsx", import.meta.url)), "utf8");
  assert.doesNotMatch(composer, /data\.identity|updateDraft\(\{ identity/);
  assert.match(composer, /useOptimistic/);
});

test("ID18/RL26 Library and Identity expose explicit Thumbnail Style Reference only", () => {
  const videoCard = readFileSync(fileURLToPath(new URL("../../components/library/video-card.tsx", import.meta.url)), "utf8");
  const channelCard = readFileSync(fileURLToPath(new URL("../../components/library/channel-card.tsx", import.meta.url)), "utf8");
  const identityPage = readFileSync(fileURLToPath(new URL("../../app/identity/page.tsx", import.meta.url)), "utf8");
  const identityRefs = readFileSync(
    fileURLToPath(new URL("../../components/identity-style-references.tsx", import.meta.url)),
    "utf8",
  );
  // Explicit, per-video only: a tracked channel card never offers promotion.
  assert.match(videoCard, /promoteThumbnailStyleAction/);
  assert.match(videoCard, /Save thumbnail to Identity/);
  assert.doesNotMatch(channelCard, /promoteThumbnailStyleAction|Save thumbnail to Identity/);
  assert.match(identityRefs, /Thumbnail Style References you promoted from Library/);
  assert.match(identityPage, /ThumbnailStyleReferenceList/);
  assert.doesNotMatch(identityPage, /aren.t available yet/);
});

test("ID23 engine payload includes promoted thumb when Identity is on, omits when off", () => {
  const styleValue = [
    JSON.stringify({
      youtubeId: "c4PinThumb1",
      title: "Proof-first endgame",
      thumbUrl: "https://i.ytimg.com/vi/c4PinThumb1/hqdefault.jpg",
      url: "https://www.youtube.com/watch?v=c4PinThumb1",
      source: "library_pin",
      itemId: "item-1",
    }),
  ];
  const on = engineUserPayload(
    packageCtx({
      channelMemoryOn: false,
      identity: {
        refs: [],
        enabled: { global: true, creator: true, channel: true, thumb: true, script: true, voice: true },
        cards: [
          {
            card: "creative_thumb",
            key: "style_references",
            value: styleValue,
            provenance: "creator_set",
            locked: false,
          },
        ],
      },
    }),
    "thumbnail",
  );
  assert.match(on, /Thumbnail Style Reference youtube:c4PinThumb1/);
  assert.match(on, /Proof-first endgame/);
  const off = engineUserPayload(
    packageCtx({
      identity: {
        refs: [],
        cards: [],
        enabled: { global: false, creator: false, channel: false, thumb: false, script: false, voice: false },
      },
    }),
    "thumbnail",
  );
  assert.doesNotMatch(off, /c4PinThumb1/);
  assert.doesNotMatch(off, /style_references/);
});

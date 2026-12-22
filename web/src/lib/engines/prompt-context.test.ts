import assert from "node:assert/strict";
import test from "node:test";
import { creatorBrief, engineUserPayload } from "./prompt.ts";
import type { EngineContext } from "./types.ts";

const base: EngineContext = {
  topic: "cold showers",
  kind: "next",
  brain: { packaging: {}, content: {}, structure: {}, creator: {}, ready: false },
  identity: {
    refs: [],
    cards: [{ card: "channel", key: "niche", value: "Fitness for desk workers", provenance: "creator_set", locked: false }],
  },
  voice: { block: "", keepPhrases: [], copy: "CREATOR LANGUAGE: Hinglish" },
};

test("titles and thumbnails get the creator's language line; the script prompt does not repeat it", () => {
  assert.match(engineUserPayload(base, "package"), /CREATOR LANGUAGE: Hinglish/);
  assert.match(engineUserPayload(base, "thumbnail"), /CREATOR LANGUAGE: Hinglish/);
  assert.doesNotMatch(engineUserPayload(base, "script"), /CREATOR LANGUAGE/);
});

test("B-roll is planned against the written script", () => {
  const payload = engineUserPayload(
    { ...base, sections: [{ idx: 1, title: "Why it hurts", talkingPoints: "Cold shock · breathing" }, { idx: 0, title: "Hook", talkingPoints: "Day 30" }] },
    "broll",
  );
  assert.match(payload, /WRITTEN SCRIPT[^\n]*\n- idx 0 · Hook: Day 30\n- idx 1 · Why it hurts: Cold shock · breathing/);
});

test("the creator brief carries Identity cards and language for Research and Kit", () => {
  const brief = creatorBrief(base);
  assert.match(brief, /channel\.niche \[creator_set\]: Fitness for desk workers/);
  assert.match(brief, /CREATOR LANGUAGE: Hinglish/);
});

test("identity switched off: the creator brief carries no cards and no language", async () => {
  const { assembleIdentityInput } = await import("../identity/assemble.ts");
  const fields = [
    { card: "channel" as const, key: "niche", value: "Fitness for desk workers", provenance: "creator_set" as const, locked: false },
    { card: "creative_voice" as const, key: "language", value: "Hinglish", provenance: "creator_set" as const, locked: false },
  ];
  const settings = { userId: "u", globalOn: false, creatorOn: false, channelOn: false, thumbOn: false, scriptOn: false, voiceOn: false, updatedAt: null };
  const off = assembleIdentityInput({ settings, fields: fields as never, refs: [], faceApproved: false });
  const brief = creatorBrief({ ...base, identity: off, voice: null });
  assert.doesNotMatch(brief, /Fitness for desk workers|Hinglish/);
  assert.match(brief, /Identity is off/);

  const channelOnly = assembleIdentityInput({ settings: { ...settings, globalOn: true, channelOn: true }, fields: fields as never, refs: [], faceApproved: false });
  const partial = creatorBrief({ ...base, identity: channelOnly, voice: null });
  assert.match(partial, /Fitness for desk workers/);
  assert.doesNotMatch(partial, /Hinglish/);
});

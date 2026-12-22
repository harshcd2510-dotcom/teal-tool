import assert from "node:assert/strict";
import test from "node:test";
import { assembleIdentityInput } from "./assemble.ts";
import { applyLessonToIdentity, applyChoiceReadToIdentity, IdentityLessonWriteError } from "./lessons-guard.ts";
import { defaultIdentitySettings, defaultVideoOverride, resolveIdentityEnabled } from "./resolve.ts";
import { isAllowedYoutubeSeedKey, isForbiddenIdentityMetricKey, THUMB_FIELDS } from "./catalog.ts";
import { STYLE_REFERENCES_KEY } from "./style-references.ts";
import type { IdentityFieldRecord } from "./types.ts";

function field(partial: Partial<IdentityFieldRecord> & Pick<IdentityFieldRecord, "key" | "card">): IdentityFieldRecord {
  return {
    id: partial.id ?? partial.key,
    userId: partial.userId ?? "user-a",
    card: partial.card,
    key: partial.key,
    value: partial.value ?? "",
    provenance: partial.provenance ?? "creator_set",
    locked: partial.locked ?? false,
    updatedAt: partial.updatedAt ?? new Date("2026-09-18T00:00:00Z"),
  };
}

test("ID4 resolve: global Identity OFF omits every subsection unless force-on", () => {
  const settings = { ...defaultIdentitySettings("user-a"), globalOn: false };
  const enabled = resolveIdentityEnabled(settings);
  assert.equal(enabled.global, false);
  assert.equal(enabled.channel, false);
  assert.equal(enabled.thumb, false);
  const forced = resolveIdentityEnabled(settings, { ...defaultVideoOverride("vid-a"), thumb: "force_on" });
  assert.equal(forced.thumb, true);
  assert.equal(forced.channel, false);
});

test("ID5 assemble: Thumbnail subsection OFF drops thumb style, keeps Channel", () => {
  const settings = { ...defaultIdentitySettings("user-a"), thumbOn: false };
  const identity = assembleIdentityInput({
    faceApproved: true,
    settings,
    fields: [
      field({ card: "channel", key: "core_promise", value: "Clear chess improvement" }),
      field({ card: "creative_thumb", key: "face_usage", value: "on" }),
      field({ card: "creative_thumb", key: "text_amount", value: "few words" }),
    ],
    refs: [{ kind: "front", r2Key: "r2/front" }],
  });
  assert.ok(identity.cards?.some((item) => item.key === "core_promise"));
  assert.ok(!identity.cards?.some((item) => item.card === "creative_thumb"));
  assert.equal(identity.refs.length, 1);
});

test("ID4 assemble: global OFF drops cards and likeness", () => {
  const settings = { ...defaultIdentitySettings("user-a"), globalOn: false };
  const identity = assembleIdentityInput({
    faceApproved: true,
    settings,
    fields: [field({ card: "channel", key: "core_promise", value: "Clear chess improvement" })],
    refs: [
      { kind: "front", r2Key: "a" },
      { kind: "three_quarter", r2Key: "b" },
      { kind: "smile", r2Key: "c" },
    ],
  });
  assert.equal(identity.refs.length, 0);
  assert.equal(identity.cards?.length ?? 0, 0);
  assert.equal(identity.enabled?.global, false);
});

test("ID6 assemble keeps Channel promise without needing Memory/CTR fields", () => {
  const identity = assembleIdentityInput({
    faceApproved: true,
    settings: defaultIdentitySettings("user-a"),
    fields: [field({ card: "channel", key: "core_promise", value: "Teach one chess pattern cleanly" })],
    refs: [],
  });
  assert.equal(identity.cards?.[0]?.value, "Teach one chess pattern cleanly");
  assert.ok(!identity.cards?.some((item) => /ctr|hold/i.test(item.key)));
});

test("Creator OFF plus face_usage off omit likeness refs", () => {
  const identity = assembleIdentityInput({
    faceApproved: true,
    settings: { ...defaultIdentitySettings("user-a"), creatorOn: false },
    fields: [field({ card: "creative_thumb", key: "face_usage", value: "off" })],
    refs: [{ kind: "front", r2Key: "r2/front" }],
    channelFaceFallback: true,
  });
  assert.equal(identity.refs.length, 0);
});

test("ID3 catalog: YouTube may seed title, never CTR/hold", () => {
  assert.equal(isAllowedYoutubeSeedKey("channel", "title"), true);
  assert.equal(isAllowedYoutubeSeedKey("channel", "core_promise"), false);
  assert.equal(isForbiddenIdentityMetricKey("browse_ctr"), true);
  assert.equal(isForbiddenIdentityMetricKey("hold"), true);
  assert.equal(isForbiddenIdentityMetricKey("core_promise"), false);
});

test("ID23 assemble: Memory OFF keeps style refs; Identity OFF and thumb OFF omit them", () => {
  const styleField = field({
    card: "creative_thumb",
    key: STYLE_REFERENCES_KEY,
    value: [
      JSON.stringify({
        youtubeId: "c4PinThumb1",
        title: "Proof-first endgame",
        thumbUrl: "https://i.ytimg.com/vi/c4PinThumb1/hqdefault.jpg",
        url: "https://www.youtube.com/watch?v=c4PinThumb1",
        source: "library_pin",
        itemId: "item-1",
      }),
    ],
  });
  const on = assembleIdentityInput({
    faceApproved: true,
    settings: defaultIdentitySettings("user-a"),
    fields: [
      field({ card: "channel", key: "core_promise", value: "Teach one chess pattern cleanly" }),
      styleField,
    ],
    refs: [],
  });
  assert.ok(on.cards?.some((item) => item.key === STYLE_REFERENCES_KEY));
  const thumbOff = assembleIdentityInput({
    faceApproved: true,
    settings: { ...defaultIdentitySettings("user-a"), thumbOn: false },
    fields: [styleField],
    refs: [],
  });
  assert.ok(!thumbOff.cards?.some((item) => item.key === STYLE_REFERENCES_KEY));
  const identityOff = assembleIdentityInput({
    faceApproved: true,
    settings: { ...defaultIdentitySettings("user-a"), globalOn: false },
    fields: [styleField],
    refs: [],
  });
  assert.ok(!identityOff.cards?.some((item) => item.key === STYLE_REFERENCES_KEY));
  assert.ok(!THUMB_FIELDS.some((item) => item.key === STYLE_REFERENCES_KEY));
});

test("ID8 applying a lesson or choice-read refuses Identity writes", () => {
  assert.throws(() => applyLessonToIdentity(), IdentityLessonWriteError);
  assert.throws(() => applyChoiceReadToIdentity(), IdentityLessonWriteError);
});

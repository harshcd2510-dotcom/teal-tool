import assert from "node:assert/strict";
import test from "node:test";
import type { IdentityFieldRecord } from "../identity/types.ts";
import { excerptId, measuredProfile, profileFromModel, voiceSourceKey, type VoiceSourceText } from "./profile.ts";
import type { VoiceProfileState } from "./profile-store.ts";
import { voiceProfileView } from "./profile-view.ts";

const TEXT = `Okay so here's the thing. Most people think budgeting is about spreadsheets. It's not. It's about one honest number.
Let me show you what I mean. I tracked every rupee for ninety days, and the results kind of shocked me. So what do we do?
We cap them. One number, every week. That's it. Simple, right? And if you slip, you don't quit. You reset on Monday.`;

const sources: VoiceSourceText[] = [
  { id: "a", filename: "a.txt", format: "text", text: TEXT.replace(/\s+/g, " "), durationMs: 0 },
  { id: "b", filename: "b.srt", format: "srt", text: TEXT.replace(/\s+/g, " "), durationMs: 50_000 },
];

function state(extra: Partial<VoiceProfileState> = {}): VoiceProfileState {
  return {
    status: "ready",
    profile: profileFromModel({ summary: "You talk like a friend who did the maths.", tone: "Blunt", humour: "Rare" }, sources),
    sourceKey: voiceSourceKey(sources),
    lockedKeys: [],
    hiddenExcerpts: [],
    error: null,
    buildStartedAt: null,
    builtAt: new Date("2026-10-08T06:00:00Z"),
    ...extra,
  };
}

function field(card: IdentityFieldRecord["card"], key: string, value: string, provenance: IdentityFieldRecord["provenance"], locked = false): IdentityFieldRecord {
  return { id: `${card}.${key}`, userId: "u", card, key, value, provenance, locked, updatedAt: new Date() };
}

test("view: the summary leads, details carry who set them, and meta reads like a person wrote it", () => {
  const view = voiceProfileView({ state: state({ lockedKeys: ["tone", "avoid"] }), sourceIds: ["a", "b"], voiceOn: true, fields: [] });
  assert.equal(view.status, "ready");
  assert.equal(view.stale, false);
  const profile = view.profile!;
  assert.equal(profile.basicsOnly, false);
  assert.deepEqual(profile.summary, { key: "summary", label: "How you talk", value: "You talk like a friend who did the maths.", edited: false });
  assert.equal(profile.traits[0].label, "Language", "language is the first detail a writer needs");
  assert.equal(profile.traits.find((row) => row.key === "tone")?.edited, true);
  assert.equal(profile.traits.find((row) => row.key === "humour")?.edited, false);
  assert.ok(profile.traits.some((row) => row.key === "explaining"));
  assert.equal(profile.avoid.edited, true);
  assert.equal(profile.meta.length, 4);
  assert.equal(profile.meta[0], "From 2 samples");
  assert.match(profile.meta[1], /^[\d,]+ words$/);
  assert.match(profile.meta[2], /^about \d+ words a minute$/);
  assert.equal(profile.meta[3], "Updated 8 Oct");
  assert.ok(profile.excerpts.every((row) => /^[A-Z]/.test(row.kind) && row.id.length === 16));
});

test("view: no internal words reach the creator", () => {
  const view = voiceProfileView({ state: state({ profile: measuredProfile(sources) }), sourceIds: ["a", "b"], voiceOn: true, fields: [] });
  assert.equal(view.profile?.basicsOnly, true);
  assert.doesNotMatch(JSON.stringify(view), /measured|basis|evidence|model/i);
});

test("view: samples changed since the build → out of date; a removed excerpt stays out", () => {
  const base = state();
  const hiddenId = excerptId(base.profile!.excerpts[0].text);
  const hidden = { ...base.profile!, excerpts: base.profile!.excerpts.filter((row) => excerptId(row.text) !== hiddenId) };
  const view = voiceProfileView({ state: { ...base, profile: hidden, hiddenExcerpts: [hiddenId] }, sourceIds: ["a", "b", "c"], voiceOn: false, fields: [] });
  assert.equal(view.stale, true);
  assert.equal(view.voiceOn, false);
  assert.ok(!view.profile!.excerpts.some((row) => row.id === hiddenId));
});

test("view: card suggestions never over a value the creator set or locked", () => {
  const view = voiceProfileView({
    state: state(),
    sourceIds: ["a", "b"],
    voiceOn: true,
    fields: [
      field("creative_script", "sentence_length", "Long", "creator_set"),
      field("creative_script", "rhetorical_questions", "Rarely", "teal_derived", true),
      field("creative_script", "first_person", "Rarely", "teal_derived"),
    ],
  });
  const keys = view.suggestions.map((row) => row.key);
  assert.ok(!keys.includes("creative_script.sentence_length"), "creator-set");
  assert.ok(!keys.includes("creative_script.rhetorical_questions"), "locked");
  assert.ok(keys.includes("creative_voice.pacing"));
});

test("view: nothing built yet", () => {
  assert.equal(voiceProfileView({ state: null, sourceIds: [], voiceOn: true, fields: [] }).status, "none");
  const building = voiceProfileView({ state: null, building: true, sourceIds: ["a"], voiceOn: true, fields: [] });
  assert.equal(building.status, "building");
  assert.equal(building.profile, null);
  assert.equal(building.sourceCount, 1);
});

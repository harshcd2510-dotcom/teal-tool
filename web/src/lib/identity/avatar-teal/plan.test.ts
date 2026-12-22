import assert from "node:assert/strict";
import test from "node:test";
import { cleanExtracts } from "./guide.ts";
import { AVATAR_STEPS, directValue, filledKeys, nextStep, progress, snapToOption, stepById } from "./plan.ts";

test("Avatar Teal asks a short, sweet-spot interview", () => {
  assert.ok(AVATAR_STEPS.length >= 8 && AVATAR_STEPS.length <= 12);
  const chipSteps = AVATAR_STEPS.filter((step) => step.chips);
  assert.ok(chipSteps.length >= AVATAR_STEPS.length / 2, "most steps are one tap");
  for (const step of AVATAR_STEPS) {
    assert.ok(step.ask.length <= 90, `${step.id} question stays short`);
    assert.doesNotMatch(step.ask, /ctr|hold|retention|impressions/i);
  }
});

test("nextStep skips filled and skipped questions and resumes in order", () => {
  const filled = filledKeys([
    { card: "channel", key: "topic", value: "Chess" },
    { card: "channel", key: "audience", value: "" },
  ]);
  assert.equal(nextStep(filled)?.id, "audience");
  assert.equal(nextStep(filled, { skipped: ["audience"] })?.id, "promise");
  assert.equal(nextStep(filled, { afterId: "vibe" })?.id, "hook");
  const all = filledKeys(AVATAR_STEPS.map((step) => ({ ...step.target, value: "x" })));
  assert.equal(nextStep(all), null);
  assert.deepEqual(progress(all), { done: AVATAR_STEPS.length, total: AVATAR_STEPS.length });
});

test("free answers snap to options; lists split", () => {
  assert.equal(snapToOption("channel", "tone_boundaries", "honestly pretty playful"), "Playful");
  assert.equal(snapToOption("channel", "tone_boundaries", "calm but bold"), null);
  assert.equal(directValue(stepById("vibe")!, "super calm"), "Calm");
  assert.deepEqual(directValue(stepById("formats")!, "explainer, story and tutorial"), ["Explainer", "Story", "Tutorial"]);
  assert.equal(directValue(stepById("about")!, "  chess  "), "chess");
  assert.equal(directValue(stepById("about")!, "   "), null);
});

test("cleanExtracts keeps known fields, valid options, and never metrics or Face", () => {
  const rows = cleanExtracts([
    { card: "channel", key: "audience", value: "Beginners" },
    { card: "channel", key: "tone_boundaries", value: "playful" },
    { card: "channel", key: "cta_philosophy", value: "Aggressive" },
    { card: "channel", key: "formats", value: "Explainer, Story" },
    { card: "channel", key: "browse_ctr", value: "9%" },
    { card: "channel", key: "title", value: "Renamed" },
    { card: "creator", key: "front", value: "x" },
    { card: "channel", key: "made_up", value: "x" },
  ]);
  assert.deepEqual(rows, [
    { card: "channel", key: "audience", value: "Beginners" },
    { card: "channel", key: "tone_boundaries", value: "Playful" },
    { card: "channel", key: "formats", value: ["Explainer", "Story"] },
  ]);
});

test("channel step: paste while My channels is empty, confirm the connected channel once", async () => {
  const { channelStepFor, CHANNEL_PASTE_ASK } = await import("./plan.ts");
  assert.deepEqual(channelStepFor({ connectedTitle: null, myChannelsCount: 0, answered: false }), { kind: "paste", ask: CHANNEL_PASTE_ASK });
  assert.equal(channelStepFor({ connectedTitle: null, myChannelsCount: 1, answered: false }), null);
  const confirm = channelStepFor({ connectedTitle: "Chess Corner", myChannelsCount: 1, answered: false });
  assert.equal(confirm?.kind, "confirm");
  assert.match(confirm?.ask ?? "", /Chess Corner/);
  assert.equal(channelStepFor({ connectedTitle: "Chess Corner", myChannelsCount: 2, answered: false }), null);
  assert.equal(channelStepFor({ connectedTitle: "Chess Corner", myChannelsCount: 1, answered: true }), null);
  assert.equal(channelStepFor({ connectedTitle: null, myChannelsCount: 0, answered: true }), null);
});

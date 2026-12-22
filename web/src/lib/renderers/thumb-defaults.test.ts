import assert from "node:assert/strict";
import test from "node:test";
import { packageThumbPlan, shouldAskBestThumb, wantsBestThumb } from "./thumb-defaults.ts";

const slots = [
  { slot: "a", recommended: false },
  { slot: "b", recommended: true },
  { slot: "c", recommended: false },
] as const;

test("Pro and Premium include a best thumbnail by default; Starter doesn't", () => {
  assert.equal(wantsBestThumb("starter", null), false);
  assert.equal(wantsBestThumb("pro", null), true);
  assert.equal(wantsBestThumb("premium", null), true);
  assert.equal(wantsBestThumb("starter", true), true);
  assert.equal(wantsBestThumb("pro", false), false);
});

test("Starter and Pro are asked once; Premium never", () => {
  assert.equal(shouldAskBestThumb("starter", null), true);
  assert.equal(shouldAskBestThumb("pro", null), true);
  assert.equal(shouldAskBestThumb("premium", null), false);
  assert.equal(shouldAskBestThumb("pro", false), false);
  assert.equal(shouldAskBestThumb("starter", true), false);
});

test("Pro/Premium: best on the recommended slot, then Grok and GPT Image Medium", () => {
  const plan = packageThumbPlan({ plan: "pro", alwaysBest: null, creditsLeft: 300, slots: [...slots] });
  assert.deepEqual(plan, {
    b: { tier: "best" },
    a: { tier: "standard", model: "grok" },
    c: { tier: "standard", model: "gpt-medium" },
  });
});

test("Starter: three standard (GPT Image Medium, Grok, Grok)", () => {
  const plan = packageThumbPlan({ plan: "starter", alwaysBest: null, creditsLeft: 50, slots: [...slots] });
  assert.deepEqual(plan, {
    b: { tier: "standard", model: "gpt-medium" },
    a: { tier: "standard", model: "grok" },
    c: { tier: "standard", model: "grok" },
  });
});

test("Starter who opted in gets a best one; anyone without 4 credits falls back to standard", () => {
  assert.deepEqual(packageThumbPlan({ plan: "starter", alwaysBest: true, creditsLeft: 50, slots: [...slots] }).b, { tier: "best" });
  const broke = packageThumbPlan({ plan: "premium", alwaysBest: null, creditsLeft: 3, slots: [...slots] });
  assert.deepEqual(broke.b, { tier: "standard", model: "gpt-medium" });
});

test("no recommended slot: the first slot gets the best one", () => {
  const plan = packageThumbPlan({
    plan: "premium",
    alwaysBest: null,
    creditsLeft: 1000,
    slots: [
      { slot: "a", recommended: false },
      { slot: "b", recommended: false },
    ],
  });
  assert.deepEqual(plan, { a: { tier: "best" }, b: { tier: "standard", model: "grok" } });
});

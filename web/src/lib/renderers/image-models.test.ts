import assert from "node:assert/strict";
import test from "node:test";
import {
  BEST_THUMB_CREDITS,
  IMAGE_MODELS,
  POOL_LOW_PERCENT,
  fallbackChain,
  isPoolLow,
  standardStartModel,
} from "./image-models.ts";

test("prices and models match the ADR in one place", () => {
  assert.equal(BEST_THUMB_CREDITS, 4);
  assert.equal(IMAGE_MODELS["flare-high"].tier, "best");
  assert.equal(IMAGE_MODELS["flare-high"].model, "gpt-image-2.5-flare");
  assert.equal(IMAGE_MODELS["flare-high"].quality, "high");
  assert.equal(IMAGE_MODELS["gpt-medium"].quality, "medium");
  assert.equal(IMAGE_MODELS.grok.provider, "replicate");
  assert.equal("muse" in IMAGE_MODELS, false);
  // Starter's three standard (GPT Medium + Grok + Grok) stays around $0.11 for the pool.
  const three = IMAGE_MODELS["gpt-medium"].usd + 2 * IMAGE_MODELS.grok.usd;
  assert.ok(three <= 0.11 + 1e-9, String(three));
  // A best render's cost fits inside its credit price (1 credit ≈ $0.02).
  assert.ok(IMAGE_MODELS["flare-high"].usd <= BEST_THUMB_CREDITS * 0.02);
});

test("fallback chains: Flare → Grok → GPT Medium; the two standard models back each other up", () => {
  assert.deepEqual(fallbackChain("flare-high"), ["flare-high", "grok", "gpt-medium"]);
  assert.deepEqual(fallbackChain("gpt-medium"), ["gpt-medium", "grok"]);
  assert.deepEqual(fallbackChain("grok"), ["grok", "gpt-medium"]);
});

test("a low pool starts standard thumbnails on GPT Image Medium (the cheapest)", () => {
  assert.equal(isPoolLow({ dayLeftPct: 80, monthLeftPct: 90 }), false);
  assert.equal(isPoolLow({ dayLeftPct: POOL_LOW_PERCENT, monthLeftPct: 90 }), true);
  assert.equal(isPoolLow({ dayLeftPct: 90, monthLeftPct: 5 }), true);
  assert.equal(standardStartModel("grok", false), "grok");
  assert.equal(standardStartModel("gpt-medium", true), "gpt-medium");
  assert.equal(standardStartModel("grok", true), "gpt-medium");
});

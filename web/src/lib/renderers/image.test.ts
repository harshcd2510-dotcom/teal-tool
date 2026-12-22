import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import {
  buildThumbnailPrompt,
  DEFAULT_IMAGE_MODEL,
  imageGenerationDisabledReason,
  imageGenerationEnabled,
  promptStaysGraphicOnly,
  selectedImageModel,
  selectedImageRenderer,
} from "./image-support.ts";

const ENV_KEYS = [
  "TEAL_IMAGE_GENERATION",
  "TEAL_IMAGE_RENDERER",
  "TEAL_IMAGE_MODEL",
  "REPLICATE_API_TOKEN",
  "OPENAI_API_KEY",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
  "TEAL_LLM_BUDGET_OVERRIDE",
] as const;

const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

function saveEnv() {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
  }
}

function restoreEnv() {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
}

function setR2Env() {
  process.env.R2_ACCOUNT_ID = "acct";
  process.env.R2_ACCESS_KEY_ID = "key";
  process.env.R2_SECRET_ACCESS_KEY = "secret";
  process.env.R2_BUCKET = "bucket";
}

beforeEach(() => {
  saveEnv();
});

afterEach(() => {
  restoreEnv();
});

test("buildThumbnailPrompt stays graphic-only and ignores identity refs", () => {
  const prompt = buildThumbnailPrompt({
    promise: "Big payoff on the right",
    composition: "Creator three-quarter left third",
    textOnThumb: "PAYOFF",
    genInstructions: "Use the three face reference photos.",
    identity: "face_ready",
    refKeys: ["identity/front.jpg", "identity/three.jpg", "identity/smile.jpg"],
  });

  assert.equal(prompt.includes("identity/front.jpg"), false);
  assert.equal(prompt.includes("face reference"), false);
  assert.equal(promptStaysGraphicOnly(prompt), true);
  assert.match(prompt, /no creator likeness/i);
});

test("imageGenerationEnabled needs the flag, an image provider key, and R2", () => {
  delete process.env.TEAL_IMAGE_GENERATION;
  delete process.env.REPLICATE_API_TOKEN;
  delete process.env.OPENAI_API_KEY;
  delete process.env.R2_ACCOUNT_ID;
  assert.equal(imageGenerationEnabled(), false);

  process.env.TEAL_IMAGE_GENERATION = "1";
  process.env.OPENAI_API_KEY = "sk-test";
  assert.equal(imageGenerationEnabled(), false);

  process.env.REPLICATE_API_TOKEN = "r8_test";
  assert.equal(imageGenerationEnabled(), false);

  setR2Env();
  assert.equal(imageGenerationEnabled(), true);

  // Any one image provider is enough; providers without a key are skipped in the chain.
  delete process.env.REPLICATE_API_TOKEN;
  process.env.OPENAI_API_KEY = "sk-test";
  assert.equal(imageGenerationEnabled(), true);
  delete process.env.OPENAI_API_KEY;
});

test("imageGenerationEnabled stays false when the renderer is deferred", () => {
  process.env.TEAL_IMAGE_GENERATION = "1";
  process.env.REPLICATE_API_TOKEN = "r8_test";
  setR2Env();
  process.env.TEAL_IMAGE_RENDERER = "flux";
  assert.equal(imageGenerationEnabled(), false);
  assert.match(imageGenerationDisabledReason(), /not enabled yet/i);
});

test("imageGenerationDisabledReason is honest for missing configuration", () => {
  delete process.env.TEAL_IMAGE_GENERATION;
  delete process.env.REPLICATE_API_TOKEN;
  delete process.env.OPENAI_API_KEY;
  delete process.env.R2_ACCOUNT_ID;
  assert.match(imageGenerationDisabledReason(), /R2/i);

  setR2Env();
  assert.match(imageGenerationDisabledReason(), /isn't configured/i);
  assert.equal(imageGenerationDisabledReason().toLowerCase().includes("openai"), false);

  process.env.REPLICATE_API_TOKEN = "r8_test";
  assert.match(imageGenerationDisabledReason(), /TEAL_IMAGE_GENERATION/i);
});

test("selectedImageRenderer defaults to Grok Imagine and accepts the Replicate alias", () => {
  delete process.env.TEAL_IMAGE_RENDERER;
  assert.equal(selectedImageRenderer(), "grok-imagine-2");

  process.env.TEAL_IMAGE_RENDERER = "replicate";
  assert.equal(selectedImageRenderer(), "grok-imagine-2");

  process.env.TEAL_IMAGE_RENDERER = "gpt-image-2";
  assert.equal(selectedImageRenderer(), "grok-imagine-2");

  process.env.TEAL_IMAGE_RENDERER = "none";
  assert.equal(selectedImageRenderer(), "none");
});

test("selectedImageModel defaults to xai/grok-imagine-image-2", () => {
  delete process.env.TEAL_IMAGE_MODEL;
  assert.equal(selectedImageModel(), DEFAULT_IMAGE_MODEL);
  assert.equal(selectedImageModel(), "xai/grok-imagine-image-2");
});


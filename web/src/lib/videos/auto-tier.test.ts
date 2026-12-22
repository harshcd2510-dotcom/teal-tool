import assert from "node:assert/strict";
import test from "node:test";
import { resolveAutoTier } from "./auto-tier.ts";

test("resolveAutoTier honors explicit tier when provided", () => {
  assert.equal(resolveAutoTier("instant"), "instant");
  assert.equal(resolveAutoTier("quality"), "quality");
});

test("resolveAutoTier picks instant when no LLM key is configured", () => {
  const keys = ["DEEPSEEK_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"] as const;
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    for (const key of keys) delete process.env[key];
    assert.equal(resolveAutoTier(), "instant");
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test("resolveAutoTier picks quality when an LLM provider key exists", () => {
  const prev = process.env.DEEPSEEK_API_KEY;
  try {
    process.env.DEEPSEEK_API_KEY = "sk-test-key";
    assert.equal(resolveAutoTier(), "quality");
  } finally {
    if (prev === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = prev;
  }
});

test("resolveAutoTier picks quality when a cheaper-fallback provider key exists", () => {
  const prevDeepseek = process.env.DEEPSEEK_API_KEY;
  const prevOpen = process.env.OPENAI_API_KEY;
  const prevGemini = process.env.GEMINI_API_KEY;
  try {
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.OPENAI_API_KEY;
    process.env.GEMINI_API_KEY = "gem-test-key";
    assert.equal(resolveAutoTier(), "quality");
  } finally {
    if (prevDeepseek === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = prevDeepseek;
    if (prevOpen === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpen;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
  }
});

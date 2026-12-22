import assert from "node:assert/strict";
import test from "node:test";
import { budgetCapInr, devCeilingActive, estimateTokensFromText, formatInr, inrFromUsd, usdCost } from "./spend.ts";

test("usdCost prices prompt and completion tokens per million", () => {
  assert.equal(usdCost({ promptTokens: 1_000_000, completionTokens: 500_000, inputUsdPerMillion: 0.2, outputUsdPerMillion: 2 }), 1.2);
  assert.equal(usdCost({ promptTokens: -5, completionTokens: 0, inputUsdPerMillion: 1, outputUsdPerMillion: 1 }), 0);
});

test("budget cap and INR helpers read the environment safely", () => {
  const saved = { cap: process.env.TEAL_LLM_BUDGET_INR, rate: process.env.TEAL_USD_INR };
  try {
    process.env.TEAL_LLM_BUDGET_INR = "not-a-number";
    assert.equal(budgetCapInr(), 400);
    process.env.TEAL_USD_INR = "80";
    assert.equal(inrFromUsd(1), 80);
    assert.equal(formatInr(3.456), "₹3.46");
    assert.equal(estimateTokensFromText("abcdefgh"), 2);
  } finally {
    if (saved.cap === undefined) delete process.env.TEAL_LLM_BUDGET_INR; else process.env.TEAL_LLM_BUDGET_INR = saved.cap;
    if (saved.rate === undefined) delete process.env.TEAL_USD_INR; else process.env.TEAL_USD_INR = saved.rate;
  }
});

test("the global spend ceiling is a development limit, off in production unless set", () => {
  const env = process.env as Record<string, string | undefined>;
  const saved = { node: env.NODE_ENV, cap: env.TEAL_LLM_BUDGET_INR, override: env.TEAL_LLM_BUDGET_OVERRIDE };
  const put = (key: string, value: string | undefined) => (value === undefined ? delete env[key] : (env[key] = value));
  try {
    put("TEAL_LLM_BUDGET_OVERRIDE", undefined);
    put("NODE_ENV", "development");
    put("TEAL_LLM_BUDGET_INR", undefined);
    assert.equal(devCeilingActive(), true);
    put("NODE_ENV", "production");
    assert.equal(devCeilingActive(), false);
    put("TEAL_LLM_BUDGET_INR", "5000");
    assert.equal(devCeilingActive(), true);
    put("TEAL_LLM_BUDGET_OVERRIDE", "1");
    assert.equal(devCeilingActive(), false);
  } finally {
    put("NODE_ENV", saved.node);
    put("TEAL_LLM_BUDGET_INR", saved.cap);
    put("TEAL_LLM_BUDGET_OVERRIDE", saved.override);
  }
});

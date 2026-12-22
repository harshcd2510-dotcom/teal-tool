import assert from "node:assert/strict";
import test from "node:test";
import {
  buildChatCompletionPayload,
  isOpenRouterRoute,
  openRouterBilledUsd,
  openRouterProviderPreferences,
  settleActualUsd,
} from "./chat-payload.ts";
import type { AnyLlmRoute } from "./routes.ts";

const base: AnyLlmRoute = {
  provider: "deepseek",
  model: "deepseek-flash",
  baseUrl: "https://api.deepseek.com",
  apiKeyEnv: "DEEPSEEK_API_KEY",
  apiKey: "sk",
  inputUsdPerMillion: 0.44,
  outputUsdPerMillion: 1.32,
  timeoutMs: 1000,
  maxOutputTokens: 4000,
  expectedOutputTokens: 100,
  thinking: "enabled",
};
const input = { system: "s", user: "u", schemaName: "x" };

test("Auto DeepSeek keeps thinking on with high effort", () => {
  const body = buildChatCompletionPayload(base, input);
  assert.deepEqual(body.thinking, { type: "enabled" });
  assert.equal(body.reasoning_effort, "high");
  assert.equal(body.max_tokens, 4000);
  assert.equal(body.temperature, 0.5);
});

test("GPT-6 Luna uses max_completion_tokens, high effort and no temperature", () => {
  const body = buildChatCompletionPayload(
    { ...base, provider: "openai", model: "gpt-6-luna", reasoning: "effort", omitTemperature: true, maxTokensField: "max_completion_tokens" },
    input,
  );
  assert.equal(body.max_completion_tokens, 4000);
  assert.equal(body.max_tokens, undefined);
  assert.equal(body.temperature, undefined);
  assert.equal(body.reasoning_effort, "high");
  assert.equal(body.thinking, undefined);
});

test("Sonnet 5.5 sends no temperature or response_format", () => {
  const body = buildChatCompletionPayload(
    { ...base, provider: "anthropic", model: "claude-sonnet-5-5", reasoning: "anthropic", omitTemperature: true },
    input,
  );
  assert.equal(body.temperature, undefined);
  assert.equal(body.response_format, undefined);
});

test("GLM turns thinking on", () => {
  const body = buildChatCompletionPayload({ ...base, provider: "zai", model: "glm-5.3", reasoning: "zai" }, input);
  assert.deepEqual(body.thinking, { type: "enabled" });
  assert.equal(body.reasoning_effort, undefined);
});

const openRouter: AnyLlmRoute = {
  ...base,
  provider: "openrouter",
  model: "z-ai/glm-5.3-flash",
  baseUrl: "https://openrouter.ai/api/v1",
  apiKeyEnv: "OPENROUTER_API_KEY",
  thinking: "default",
};

test("OpenRouter route gets a provider object; direct DeepSeek does not", () => {
  const viaRouter = buildChatCompletionPayload(openRouter, input, {});
  const direct = buildChatCompletionPayload(base, input, {});
  assert.deepEqual(viaRouter.provider, { data_collection: "deny", zdr: true });
  assert.equal(direct.provider, undefined);
});

test("TEAL_OPENROUTER_PRIVACY zdr / deny / off / unknown", () => {
  assert.deepEqual(openRouterProviderPreferences({}), { data_collection: "deny", zdr: true });
  assert.deepEqual(openRouterProviderPreferences({ TEAL_OPENROUTER_PRIVACY: "zdr" }), { data_collection: "deny", zdr: true });
  assert.deepEqual(openRouterProviderPreferences({ TEAL_OPENROUTER_PRIVACY: "deny" }), { data_collection: "deny" });
  assert.equal(openRouterProviderPreferences({ TEAL_OPENROUTER_PRIVACY: "off" }), undefined);
  assert.deepEqual(openRouterProviderPreferences({ TEAL_OPENROUTER_PRIVACY: "banana" }), { data_collection: "deny", zdr: true });
  assert.equal(buildChatCompletionPayload(openRouter, input, { TEAL_OPENROUTER_PRIVACY: "off" }).provider, undefined);
  assert.deepEqual(
    buildChatCompletionPayload(openRouter, input, { TEAL_OPENROUTER_PRIVACY: "deny" }).provider,
    { data_collection: "deny" },
  );
});

test("isOpenRouterRoute uses provider or host, not the model name", () => {
  assert.equal(isOpenRouterRoute({ provider: "openrouter", baseUrl: "https://api.deepseek.com" }), true);
  assert.equal(isOpenRouterRoute({ provider: "deepseek", baseUrl: "https://openrouter.ai/api/v1" }), true);
  assert.equal(isOpenRouterRoute({ provider: "deepseek", baseUrl: "https://api.deepseek.com" }), false);
  assert.equal(isOpenRouterRoute({ provider: "openai", baseUrl: "https://api.openai.com/v1" }), false);
});

test("OpenRouter usage.cost is used when it is a finite number ≥ 0", () => {
  const tokenUsd = 0.001;
  assert.equal(settleActualUsd(openRouter, { cost: 0.0123 }, tokenUsd), 0.0123);
  assert.equal(settleActualUsd(openRouter, { cost: 0 }, tokenUsd), 0);
  assert.equal(openRouterBilledUsd({ cost: 0.5 }), 0.5);
});

test("OpenRouter usage.cost is ignored when missing, negative, or a string", () => {
  const tokenUsd = 0.001;
  assert.equal(settleActualUsd(openRouter, undefined, tokenUsd), tokenUsd);
  assert.equal(settleActualUsd(openRouter, {}, tokenUsd), tokenUsd);
  assert.equal(settleActualUsd(openRouter, { cost: -1 }, tokenUsd), tokenUsd);
  assert.equal(settleActualUsd(openRouter, { cost: "0.0123" }, tokenUsd), tokenUsd);
  assert.equal(settleActualUsd(openRouter, { cost: Number.NaN }, tokenUsd), tokenUsd);
  assert.equal(openRouterBilledUsd({ cost: "0.1" }), undefined);
});

test("non-OpenRouter routes keep token usd even when usage.cost is present", () => {
  assert.equal(settleActualUsd(base, { cost: 9.99 }, 0.002), 0.002);
});

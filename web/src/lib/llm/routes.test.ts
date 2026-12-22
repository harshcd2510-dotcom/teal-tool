import assert from "node:assert/strict";
import test from "node:test";
import { buildChatCompletionPayload } from "./chat-payload.ts";
import { DEFAULT_DEEPSEEK_MODEL, type ResolvedLlmRoute } from "./routes.ts";

const deepseekRoute: ResolvedLlmRoute = {
  provider: "deepseek",
  model: DEFAULT_DEEPSEEK_MODEL,
  baseUrl: "https://api.deepseek.com",
  apiKeyEnv: "DEEPSEEK_API_KEY",
  apiKey: "sk-test",
  inputUsdPerMillion: 0.44,
  outputUsdPerMillion: 1.32,
  timeoutMs: 45_000,
  maxOutputTokens: 2500,
  expectedOutputTokens: 1200,
  thinking: "enabled",
};

const openaiRoute: ResolvedLlmRoute = {
  provider: "openai",
  model: "gpt-4.1-mini",
  baseUrl: "https://api.openai.com/v1",
  apiKeyEnv: "OPENAI_API_KEY",
  apiKey: "sk-test-openai",
  inputUsdPerMillion: 0.4,
  outputUsdPerMillion: 1.6,
  timeoutMs: 45_000,
  maxOutputTokens: 2500,
  expectedOutputTokens: 1200,
  thinking: "default",
};

const geminiRoute: ResolvedLlmRoute = {
  provider: "gemini",
  model: "gemini-2.5-flash",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  apiKeyEnv: "GEMINI_API_KEY",
  apiKey: "test-gemini",
  inputUsdPerMillion: 0.3,
  outputUsdPerMillion: 2.5,
  timeoutMs: 45_000,
  maxOutputTokens: 2500,
  expectedOutputTokens: 1200,
  thinking: "default",
};

const input = {
  system: "You are a YouTube packaging producer.",
  user: "Topic: The Physics of Black Holes",
  schemaName: "packages",
};

test("DeepSeek route receives model deepseek-flash and thinking enabled payload", () => {
  const payload = buildChatCompletionPayload(deepseekRoute, input);
  assert.equal(payload.model, DEFAULT_DEEPSEEK_MODEL);
  assert.deepEqual(payload.thinking, { type: "enabled" });
  assert.equal(payload.reasoning_effort, "high");
  assert.equal(payload.response_format && typeof payload.response_format === "object" && (payload.response_format as Record<string, unknown>).type, "json_object");
});

test("DeepSeek thinking-off override still sends disabled payload", () => {
  const payload = buildChatCompletionPayload({ ...deepseekRoute, thinking: "disabled" }, input);
  assert.deepEqual(payload.thinking, { type: "disabled" });
  assert.equal("reasoning_effort" in payload, false);
});

test("OpenAI route omits DeepSeek-specific thinking payload", () => {
  const payload = buildChatCompletionPayload(openaiRoute, input);
  assert.equal(payload.model, "gpt-4.1-mini");
  assert.equal("thinking" in payload, false, "OpenAI payload must not include thinking parameter");
});

test("Gemini route omits DeepSeek-specific thinking payload", () => {
  const payload = buildChatCompletionPayload(geminiRoute, input);
  assert.equal(payload.model, "gemini-2.5-flash");
  assert.equal("thinking" in payload, false, "Gemini payload must not include thinking parameter");
});

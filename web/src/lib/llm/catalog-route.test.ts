import assert from "node:assert/strict";
import test from "node:test";
import { resolveCatalogAttempt, resolveCatalogChain } from "./catalog-route.ts";
import { LLM_TASK_ROUTES } from "./routes.ts";

const KEYS = ["DEEPSEEK_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ZAI_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY"];

function withEnv(overrides: Record<string, string>, run: () => void) {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, overrides);
  try {
    run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const template = LLM_TASK_ROUTES.script.primary;

test("a vendor key wins over OpenRouter", () => {
  withEnv({ ANTHROPIC_API_KEY: "a", OPENROUTER_API_KEY: "r" }, () => {
    const route = resolveCatalogAttempt("opus-5.5", template, "best");
    assert.equal(route?.provider, "anthropic");
    assert.equal(route?.model, "claude-opus-5-5");
    assert.equal(route?.apiKey, "a");
    assert.equal(route?.role, "best");
    assert.equal(route?.inputUsdPerMillion, 4);
    assert.equal(route?.outputUsdPerMillion, 20);
  });
});

test("OpenRouter covers slugged models when the vendor key is missing", () => {
  withEnv({ OPENROUTER_API_KEY: "r" }, () => {
    const route = resolveCatalogAttempt("gpt-6.1-sol", template, "plan");
    assert.equal(route?.provider, "openrouter");
    assert.equal(route?.model, "openai/gpt-6.1-sol");
    assert.equal(route?.baseUrl, "https://openrouter.ai/api/v1");
    assert.equal(route?.maxTokensField, "max_tokens");
  });
});

test("no key and no slug means no route", () => {
  withEnv({ OPENROUTER_API_KEY: "r" }, () => {
    assert.equal(resolveCatalogAttempt("hemmingway-1", template, "plan"), null);
  });
  withEnv({}, () => {
    assert.equal(resolveCatalogAttempt("sonnet-5.5", template, "plan"), null);
    assert.equal(resolveCatalogAttempt("not-a-model", template, "plan"), null);
  });
});

test("a chain keeps order and skips models without keys", () => {
  withEnv({ DEEPSEEK_API_KEY: "d", ZAI_API_KEY: "z" }, () => {
    const chain = resolveCatalogChain(["sonnet-5.5", "glm-5.3", "deepseek-v4.1-flash"], template, "plan");
    assert.deepEqual(chain.map((route) => route.labId), ["glm-5.3", "deepseek-v4.1-flash"]);
    assert.ok(chain.every((route) => route.maxOutputTokens >= template.maxOutputTokens));
  });
});

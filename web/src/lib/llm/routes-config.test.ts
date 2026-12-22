import assert from "node:assert/strict";
import test from "node:test";
import {
  defaultRouteClaimsNoWinner,
  DEFAULT_DEEPSEEK_MODEL,
  DEFAULT_DEEPSEEK_THINKING,
  llmConfigured,
  LLM_TASK_ROUTES,
  resolveRoute,
  resolveRouteChain,
  taskEnvName,
} from "./routes.ts";
import { LLM_TASK_JOB_CLASS, LLM_TASKS, type LlmTask } from "./types.ts";

const PROVIDER_KEYS = ["DEEPSEEK_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY", "ZAI_API_KEY", "OPENROUTER_API_KEY", "TEAL_PLAN_ROUTING", "OPENAI_BASE_URL", "ENGINE_MODEL", "OPENAI_INPUT_USD_PER_MILLION", "OPENAI_OUTPUT_USD_PER_MILLION"] as const;

function withEnv(overrides: Record<string, string | undefined>, run: () => void) {
  const saved: Record<string, string | undefined> = {};
  const names = new Set<string>([...PROVIDER_KEYS, ...Object.keys(overrides)]);
  for (const task of LLM_TASKS) {
    names.add(taskEnvName(task, "PROVIDER"));
    names.add(taskEnvName(task, "MODEL"));
    names.add(taskEnvName(task, "BASE_URL"));
    names.add(taskEnvName(task, "INPUT_USD_PER_MILLION"));
    names.add(taskEnvName(task, "OUTPUT_USD_PER_MILLION"));
  }
  for (const name of [
    "TEAL_LLM_INPUT_USD_PER_MILLION",
    "TEAL_LLM_OUTPUT_USD_PER_MILLION",
    "TEAL_LLM_INSTANT_INPUT_USD_PER_MILLION",
    "TEAL_LLM_INSTANT_OUTPUT_USD_PER_MILLION",
    "TEAL_LLM_QUALITY_INPUT_USD_PER_MILLION",
    "TEAL_LLM_QUALITY_OUTPUT_USD_PER_MILLION",
    "TEAL_LLM_PROVIDER",
    "TEAL_LLM_MODEL",
    "TEAL_LLM_BASE_URL",
    "TEAL_LLM_INSTANT_PROVIDER",
    "TEAL_LLM_QUALITY_PROVIDER",
    "TEAL_LLM_INSTANT_MODEL",
    "TEAL_LLM_QUALITY_MODEL",
    "TEAL_LLM_INSTANT_BASE_URL",
    "TEAL_LLM_QUALITY_BASE_URL",
  ]) {
    names.add(name);
  }
  for (const name of names) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
  try {
    for (const [name, value] of Object.entries(overrides)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    run();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("JR1 JR2 every LlmTask has a Flash-default table row", () => {
  const required: LlmTask[] = [
    "package",
    "script",
    "broll",
    "thumbnail",
    "ask_classify",
    "ask_rewrite",
    "ask_pack",
    "kit",
    "chapters",
    "research",
    "doctor",
    "identity_guide",
    "insight_copy",
    "motion_prompt",
    "voice_profile",
  ];
  assert.deepEqual([...LLM_TASKS].sort(), [...required].sort());
  for (const task of LLM_TASKS) {
    const spec = LLM_TASK_ROUTES[task];
    assert.equal(spec.jobClass, LLM_TASK_JOB_CLASS[task]);
    assert.equal(spec.primary.provider, "deepseek");
    assert.equal(spec.primary.model, DEFAULT_DEEPSEEK_MODEL);
    assert.equal(spec.primary.thinking, DEFAULT_DEEPSEEK_THINKING);
    assert.equal(defaultRouteClaimsNoWinner(spec.primary), true);
  }
});

test("JR8 default primaries do not tattoo Gemini/Sonnet/Opus as architecture", () => {
  for (const task of LLM_TASKS) {
    const model = LLM_TASK_ROUTES[task].primary.model.toLowerCase();
    assert.equal(model.includes("sonnet"), false);
    assert.equal(model.includes("opus"), false);
    assert.equal(model.includes("fable"), false);
    assert.equal(model.includes("gemini"), false);
  }
});

test("JR5 resolveRoute returns null when no provider keys are configured", () => {
  withEnv({}, () => {
    assert.equal(resolveRoute("package", "instant"), null);
    assert.equal(resolveRoute("doctor", "quality"), null);
    assert.equal(llmConfigured(), false);
    assert.deepEqual(resolveRouteChain("script", "quality"), []);
  });
});

test("an Anthropic-, Z.ai- or OpenRouter-only setup still counts as configured (plan routes reach it)", () => {
  for (const key of ["ANTHROPIC_API_KEY", "ZAI_API_KEY", "OPENROUTER_API_KEY"]) {
    withEnv({ [key]: "k" }, () => assert.equal(llmConfigured(), true, key));
    withEnv({ [key]: "k", TEAL_PLAN_ROUTING: "0" }, () => assert.equal(llmConfigured(), false, `${key} without plan routing`));
  }
});

test("JR2 resolveRoute prefers configured DeepSeek key for every task", () => {
  withEnv({ DEEPSEEK_API_KEY: "sk-test" }, () => {
    for (const task of LLM_TASKS) {
      const route = resolveRoute(task, "instant");
      assert.ok(route, task);
      assert.equal(route.provider, "deepseek");
      assert.equal(route.model, DEFAULT_DEEPSEEK_MODEL);
      assert.equal(route.thinking, DEFAULT_DEEPSEEK_THINKING);
      assert.equal(route.apiKey, "sk-test");
      assert.equal(resolveRouteChain(task, "quality")[0]?.role, "primary");
    }
    assert.equal(llmConfigured(), true);
  });
});

test("JR3 per-task env overrides only that task", () => {
  withEnv(
    {
      DEEPSEEK_API_KEY: "sk-deepseek",
      OPENAI_API_KEY: "sk-openai",
      TEAL_LLM_TASK_SCRIPT_PROVIDER: "openai",
      TEAL_LLM_TASK_SCRIPT_MODEL: "eval-candidate-not-a-lock",
      TEAL_LLM_TASK_SCRIPT_INPUT_USD_PER_MILLION: "2",
      TEAL_LLM_TASK_SCRIPT_OUTPUT_USD_PER_MILLION: "8",
    },
    () => {
      const script = resolveRouteChain("script", "quality");
      assert.equal(script[0]?.provider, "openai");
      assert.equal(script[0]?.model, "eval-candidate-not-a-lock");
      assert.equal(script[0]?.role, "primary");
      assert.equal(script[1]?.provider, "deepseek");
      assert.equal(script[1]?.role, "cheaper");

      const pack = resolveRoute("package", "quality");
      assert.ok(pack);
      assert.equal(pack.provider, "deepseek");
      assert.equal(pack.model, DEFAULT_DEEPSEEK_MODEL);
    },
  );
});

test("JR4 missing primary key uses cheaper configured provider", () => {
  withEnv({ GEMINI_API_KEY: "gem-test" }, () => {
    const chain = resolveRouteChain("package", "instant");
    assert.equal(chain.length, 1);
    assert.equal(chain[0]?.provider, "gemini");
    assert.equal(chain[0]?.role, "cheaper");
    assert.equal(llmConfigured(), true);
  });
});

test("fallback chain lists cheaper providers after a configured primary", () => {
  withEnv(
    {
      DEEPSEEK_API_KEY: "sk-deepseek",
      OPENAI_API_KEY: "sk-openai",
      GEMINI_API_KEY: "gem-test",
    },
    () => {
      const chain = resolveRouteChain("ask_classify", "instant");
      assert.deepEqual(
        chain.map((item) => `${item.role}:${item.provider}`),
        ["primary:deepseek", "cheaper:openai", "cheaper:gemini"],
      );
    },
  );
});

test("DeepSeek OpenAI-compatible base URL still satisfies the DeepSeek primary", () => {
  withEnv(
    {
      OPENAI_API_KEY: "sk-proxy",
      OPENAI_BASE_URL: "https://api.deepseek.com",
    },
    () => {
      const route = resolveRoute("thumbnail", "quality");
      assert.ok(route);
      assert.equal(route.provider, "deepseek");
      assert.equal(route.apiKey, "sk-proxy");
      assert.equal(route.baseUrl, "https://api.deepseek.com");
    },
  );
});


test("OpenAI fallback preserves legacy endpoint and model with explicit rates", () => {
  withEnv({
    OPENAI_API_KEY: "proxy-key",
    OPENAI_BASE_URL: "https://proxy.example/v1/",
    ENGINE_MODEL: "custom-model",
    OPENAI_INPUT_USD_PER_MILLION: "2",
    OPENAI_OUTPUT_USD_PER_MILLION: "8",
  }, () => {
    const route = resolveRoute("script", "quality");
    assert.equal(route?.baseUrl, "https://proxy.example/v1");
    assert.equal(route?.model, "custom-model");
    assert.equal(route?.inputUsdPerMillion, 2);
    assert.equal(route?.outputUsdPerMillion, 8);
  });
});

test("task overrides win over global and legacy OpenAI configuration", () => {
  withEnv({
    OPENAI_API_KEY: "proxy-key",
    OPENAI_BASE_URL: "https://legacy.example/v1",
    ENGINE_MODEL: "legacy-model",
    TEAL_LLM_PROVIDER: "openai",
    TEAL_LLM_MODEL: "global-model",
    TEAL_LLM_BASE_URL: "https://global.example/v1",
    TEAL_LLM_INPUT_USD_PER_MILLION: "2",
    TEAL_LLM_OUTPUT_USD_PER_MILLION: "8",
    TEAL_LLM_TASK_SCRIPT_MODEL: "task-model",
    TEAL_LLM_TASK_SCRIPT_BASE_URL: "https://task.example/v1",
    TEAL_LLM_TASK_SCRIPT_INPUT_USD_PER_MILLION: "3",
    TEAL_LLM_TASK_SCRIPT_OUTPUT_USD_PER_MILLION: "9",
  }, () => {
    const route = resolveRoute("script", "quality");
    assert.equal(route?.model, "task-model");
    assert.equal(route?.baseUrl, "https://task.example/v1");
    assert.equal(route?.inputUsdPerMillion, 3);
    assert.equal(route?.outputUsdPerMillion, 9);
    assert.equal(resolveRoute("package", "quality")?.model, "global-model");
  });
});

test("DeepSeek alias is not also retried with the same key as OpenAI", () => {
  withEnv({ OPENAI_API_KEY: "deepseek-key", OPENAI_BASE_URL: "https://api.deepseek.com" }, () => {
    assert.deepEqual(resolveRouteChain("package", "quality").map(route => route.provider), ["deepseek"]);
  });
});

test("custom model without both valid prices is skipped before spending", () => {
  for (const prices of [ {}, { TEAL_LLM_TASK_SCRIPT_INPUT_USD_PER_MILLION: "2" }, {
    TEAL_LLM_TASK_SCRIPT_INPUT_USD_PER_MILLION: "-1", TEAL_LLM_TASK_SCRIPT_OUTPUT_USD_PER_MILLION: "8",
  }, { TEAL_LLM_TASK_SCRIPT_INPUT_USD_PER_MILLION: "2", TEAL_LLM_TASK_SCRIPT_OUTPUT_USD_PER_MILLION: "Infinity" }]) {
    withEnv({ DEEPSEEK_API_KEY: "key", TEAL_LLM_TASK_SCRIPT_MODEL: "custom-model", ...prices }, () => {
      assert.equal(resolveRoute("script", "quality"), null);
      assert.equal(resolveRoute("package", "quality")?.model, DEFAULT_DEEPSEEK_MODEL);
    });
  }
  withEnv({ DEEPSEEK_API_KEY: "key", OPENAI_API_KEY: "openai-key", TEAL_LLM_TASK_SCRIPT_MODEL: "custom-model" }, () => {
    assert.equal(resolveRoute("script", "quality")?.provider, "openai");
  });
});


test("primary prices cannot bleed into default fallback providers", () => {
  withEnv({
    DEEPSEEK_API_KEY: "key", OPENAI_API_KEY: "key", GEMINI_API_KEY: "key",
    TEAL_LLM_MODEL: "custom-model", TEAL_LLM_INPUT_USD_PER_MILLION: "0.01", TEAL_LLM_OUTPUT_USD_PER_MILLION: "0.01",
  }, () => {
    const chain = resolveRouteChain("script", "quality");
    assert.equal(chain[0]?.outputUsdPerMillion, 0.01);
    assert.equal(chain.find(route => route.provider === "openai")?.outputUsdPerMillion, 1.6);
    assert.equal(chain.find(route => route.provider === "gemini")?.outputUsdPerMillion, 2.5);
  });
});

test("custom models require prices from their own model scope", () => {
  for (const scope of ["TEAL_LLM_TASK_SCRIPT", "TEAL_LLM_QUALITY"]) {
    withEnv({
      DEEPSEEK_API_KEY: "key", [`${scope}_MODEL`]: "custom-model",
      TEAL_LLM_INPUT_USD_PER_MILLION: "0.01", TEAL_LLM_OUTPUT_USD_PER_MILLION: "0.01",
    }, () => assert.equal(resolveRoute("script", "quality"), null));
    withEnv({
      DEEPSEEK_API_KEY: "key", [`${scope}_MODEL`]: "custom-model",
      [`${scope}_INPUT_USD_PER_MILLION`]: "2", [`${scope}_OUTPUT_USD_PER_MILLION`]: "8",
    }, () => assert.equal(resolveRoute("script", "quality")?.outputUsdPerMillion, 8));
  }
  withEnv({
    OPENAI_API_KEY: "key", ENGINE_MODEL: "custom-model",
    TEAL_LLM_INPUT_USD_PER_MILLION: "0.01", TEAL_LLM_OUTPUT_USD_PER_MILLION: "0.01",
  }, () => assert.equal(resolveRoute("script", "quality"), null));
});

test("retired deepseek-v4-flash alias keeps default Flash prices", () => {
  withEnv({ DEEPSEEK_API_KEY: "key", TEAL_LLM_MODEL: "deepseek-v4-flash" }, () => {
    const route = resolveRoute("package", "quality");
    assert.equal(route?.model, "deepseek-v4-flash");
    assert.equal(route?.thinking, DEFAULT_DEEPSEEK_THINKING);
    assert.equal(route?.inputUsdPerMillion, 0.44);
  });
});

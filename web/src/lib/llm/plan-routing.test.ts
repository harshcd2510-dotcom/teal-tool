import assert from "node:assert/strict";
import test from "node:test";
import {
  bestChain,
  mergeChains,
  planChain,
  planRoutingEnabled,
  taskEnvOverride,
} from "./plan-routing.ts";
import { bestRouteModels, planRouteModels } from "./route-table.ts";
import { LLM_TASK_ROUTES, type LlmRoute, type RoutedLlmAttempt } from "./routes.ts";

const ENV_KEYS = [
  "DEEPSEEK_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "ZAI_API_KEY",
  "OPENROUTER_API_KEY",
  "GEMINI_API_KEY",
  "HEMMINGWAY_API_KEY",
  "TEAL_PLAN_ROUTING",
  "TEAL_ROUTE_HEMMINGWAY",
  "TEAL_LLM_TASK_SCRIPT_PROVIDER",
  "TEAL_LLM_TASK_SCRIPT_MODEL",
  "TEAL_LLM_TASK_PACKAGE_PROVIDER",
] as const;

function withEnv(overrides: Record<string, string | undefined>, run: () => void) {
  const names = new Set<string>([...ENV_KEYS, ...Object.keys(overrides)]);
  const saved: Record<string, string | undefined> = {};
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

const template: LlmRoute = LLM_TASK_ROUTES.script.primary;

function attempt(
  input: Pick<RoutedLlmAttempt, "provider" | "model" | "baseUrl"> & Partial<RoutedLlmAttempt>,
): RoutedLlmAttempt {
  return {
    apiKeyEnv: "DEEPSEEK_API_KEY",
    apiKey: "k",
    inputUsdPerMillion: 1,
    outputUsdPerMillion: 1,
    timeoutMs: 1_000,
    maxOutputTokens: 100,
    expectedOutputTokens: 50,
    thinking: "default",
    role: "plan",
    ...input,
  };
}

test("planRoutingEnabled is on unless TEAL_PLAN_ROUTING is 0", () => {
  withEnv({}, () => assert.equal(planRoutingEnabled(), true));
  withEnv({ TEAL_PLAN_ROUTING: "1" }, () => assert.equal(planRoutingEnabled(), true));
  withEnv({ TEAL_PLAN_ROUTING: "false" }, () => assert.equal(planRoutingEnabled(), true));
  withEnv({ TEAL_PLAN_ROUTING: "0" }, () => assert.equal(planRoutingEnabled(), false));
  withEnv({ TEAL_PLAN_ROUTING: " 0 " }, () => assert.equal(planRoutingEnabled(), false));
  withEnv({ TEAL_PLAN_ROUTING: "   " }, () => assert.equal(planRoutingEnabled(), true));
});

test("taskEnvOverride is true when the task PROVIDER or MODEL env is set", () => {
  withEnv({}, () => {
    assert.equal(taskEnvOverride("script"), false);
    assert.equal(taskEnvOverride("package"), false);
  });
  withEnv({ TEAL_LLM_TASK_SCRIPT_PROVIDER: "openai" }, () => {
    assert.equal(taskEnvOverride("script"), true);
    assert.equal(taskEnvOverride("package"), false);
  });
  withEnv({ TEAL_LLM_TASK_SCRIPT_MODEL: "deepseek-flash" }, () => {
    assert.equal(taskEnvOverride("script"), true);
  });
  withEnv({ TEAL_LLM_TASK_SCRIPT_PROVIDER: "  " }, () => {
    assert.equal(taskEnvOverride("script"), false);
  });
});

test("mergeChains concatenates in order and drops later same-endpoint duplicates", () => {
  const a = attempt({ provider: "anthropic", model: "opus", baseUrl: "https://a.example", routeNote: "first" });
  const b = attempt({ provider: "zai", model: "glm", baseUrl: "https://z.example", role: "best" });
  const aAgain = attempt({
    provider: "anthropic",
    model: "opus",
    baseUrl: "https://a.example",
    apiKey: "other",
    role: "best",
    routeNote: "later",
  });
  const merged = mergeChains([a, b], [aAgain, b]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0], a);
  assert.equal(merged[1], b);
});

test("mergeChains keeps routes that differ by baseUrl and returns [] for empty input", () => {
  assert.deepEqual(mergeChains(), []);
  assert.deepEqual(mergeChains([], []), []);
  const left = attempt({ provider: "openai", model: "sol", baseUrl: "https://api.openai.com/v1" });
  const right = attempt({ provider: "openai", model: "sol", baseUrl: "https://openrouter.ai/api/v1" });
  assert.deepEqual(mergeChains([left], [right]), [left, right]);
});

test("planChain with no catalog keys is empty and still reports the pool band", () => {
  withEnv({}, () => {
    const { band, routes } = planChain(
      { plan: "premium", decision: { cls: "script", stakes: "high" }, dayLeftPct: 80, monthLeftPct: 80 },
      template,
    );
    assert.equal(band, "normal");
    assert.deepEqual(routes, []);
  });
});

test("planChain keeps planRouteModels order, plan role, and fallback notes", () => {
  withEnv({ ANTHROPIC_API_KEY: "a", ZAI_API_KEY: "z" }, () => {
    const ids = planRouteModels({ plan: "premium", cls: "script", stakes: "high", band: "normal" });
    assert.deepEqual(ids, ["opus-5.5", "sonnet-5.5", "glm-5.3"]);
    const { band, routes } = planChain(
      { plan: "premium", decision: { cls: "script", stakes: "high" }, dayLeftPct: 40, monthLeftPct: 90 },
      template,
    );
    assert.equal(band, "normal");
    assert.deepEqual(
      routes.map((route) => route.labId),
      ids,
    );
    assert.ok(routes.every((route) => route.role === "plan"));
    assert.equal(routes[0]?.routeNote, "plan premium script/high/normal");
    assert.ok(routes.slice(1).every((route) => route.routeNote === "plan premium script/high/normal · fallback"));
  });
});

test("planChain uses the tighter of day and month leftover for the pool band", () => {
  withEnv({ DEEPSEEK_API_KEY: "d", ZAI_API_KEY: "z" }, () => {
    const low = planChain(
      { plan: "starter", decision: { cls: "script", stakes: "medium" }, dayLeftPct: 24, monthLeftPct: 80 },
      template,
    );
    assert.equal(low.band, "low");
    assert.deepEqual(
      low.routes.map((route) => route.labId),
      planRouteModels({ plan: "starter", cls: "script", stakes: "medium", band: "low" }),
    );
    const critical = planChain(
      { plan: "premium", decision: { cls: "creative", stakes: "high" }, dayLeftPct: 50, monthLeftPct: 9 },
      template,
    );
    assert.equal(critical.band, "critical");
    assert.deepEqual(
      critical.routes.map((route) => route.labId),
      planRouteModels({ plan: "premium", cls: "creative", stakes: "high", band: "critical" }),
    );
  });
});

test("planChain prepends Hemmingway on chat only when TEAL_ROUTE_HEMMINGWAY=1", () => {
  withEnv(
    { TEAL_ROUTE_HEMMINGWAY: "1", HEMMINGWAY_API_KEY: "h", ZAI_API_KEY: "z", DEEPSEEK_API_KEY: "d" },
    () => {
      const chat = planChain(
        { plan: "starter", decision: { cls: "chat", stakes: "low" }, dayLeftPct: 100, monthLeftPct: 100 },
        template,
      );
      assert.deepEqual(
        chat.routes.map((route) => route.labId),
        planRouteModels({ plan: "starter", cls: "chat", stakes: "low", band: "normal", hemmingway: true }),
      );
      assert.equal(chat.routes[0]?.labId, "hemmingway-1");
      const script = planChain(
        { plan: "starter", decision: { cls: "script", stakes: "low" }, dayLeftPct: 100, monthLeftPct: 100 },
        template,
      );
      assert.ok(!script.routes.some((route) => route.labId === "hemmingway-1"));
    },
  );
  withEnv({ TEAL_ROUTE_HEMMINGWAY: "true", HEMMINGWAY_API_KEY: "h", ZAI_API_KEY: "z" }, () => {
    const chat = planChain(
      { plan: "starter", decision: { cls: "chat", stakes: "low" }, dayLeftPct: 100, monthLeftPct: 100 },
      template,
    );
    assert.ok(!chat.routes.some((route) => route.labId === "hemmingway-1"));
  });
});

test("planChain puts the label source on every route note", () => {
  withEnv({ ANTHROPIC_API_KEY: "a" }, () => {
    const { routes } = planChain(
      {
        plan: "pro",
        decision: {
          cls: "strategy",
          stakes: "high",
          labels: { task: "strategy", stakes: "high", needsWeb: false, confidence: 0.9, source: "jev" },
        },
        dayLeftPct: 70,
        monthLeftPct: 70,
      },
      template,
    );
    assert.equal(routes[0]?.routeNote, "plan pro strategy/high/normal · jev");
    assert.ok(routes.slice(1).every((route) => route.routeNote === "plan pro strategy/high/normal · jev · fallback"));
  });
});

test("bestChain follows bestRouteModels order and tags every attempt best mode", () => {
  withEnv({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o" }, () => {
    const chat = bestChain("chat", template);
    assert.deepEqual(
      chat.map((route) => route.labId),
      bestRouteModels("chat"),
    );
    assert.ok(chat.every((route) => route.role === "best"));
    assert.ok(chat.every((route) => route.routeNote === "best mode chat"));
    const reasoning = bestChain("reasoning", template);
    assert.deepEqual(
      reasoning.map((route) => route.labId),
      bestRouteModels("reasoning"),
    );
    assert.ok(reasoning.every((route) => route.routeNote === "best mode reasoning"));
  });
});

test("bestChain is empty when no Best-model keys are set", () => {
  withEnv({ DEEPSEEK_API_KEY: "d" }, () => {
    assert.deepEqual(bestChain("script", template), []);
  });
});

import assert from "node:assert/strict";
import test from "node:test";
import { LAB_MODELS } from "./models.ts";
import {
  BEST_MODEL_IDS,
  BEST_PRICES,
  POOL_BANDS,
  ROUTE_CLASSES,
  ROUTE_STAKES,
  bestRouteModels,
  planRouteModels,
  poolBand,
  routeClassForLabels,
  taskRouteClass,
} from "./route-table.ts";
import { LLM_TASKS } from "./types.ts";
import { PLAN_IDS } from "../metering/plans.ts";

const catalog = new Set(LAB_MODELS.map((model) => model.id));

test("every plan, class, stakes and band has a route of known catalog models", () => {
  for (const plan of PLAN_IDS) {
    for (const cls of ROUTE_CLASSES) {
      for (const stakes of ROUTE_STAKES) {
        for (const band of POOL_BANDS) {
          const ids = planRouteModels({ plan, cls, stakes, band });
          assert.ok(ids.length > 0, `${plan}/${cls}/${stakes}/${band}`);
          for (const id of ids) assert.ok(catalog.has(id), `${id} is not in the catalog`);
          assert.equal(new Set(ids).size, ids.length, "no duplicates");
        }
      }
    }
  }
});

test("every task maps to a route class", () => {
  for (const task of LLM_TASKS) assert.ok(ROUTE_CLASSES.includes(taskRouteClass(task)), task);
  assert.equal(taskRouteClass("script"), "script");
  assert.equal(taskRouteClass("research"), "reasoning");
  assert.equal(taskRouteClass("package"), "creative");
  assert.equal(taskRouteClass("doctor"), "chat");
  assert.equal(taskRouteClass("kit"), "quick");
});

test("ADR v0 routes: chat, reasoning and quick are the same on every plan", () => {
  for (const plan of PLAN_IDS) {
    assert.equal(planRouteModels({ plan, cls: "chat", stakes: "medium", band: "normal" })[0], "glm-5.3-flash");
    assert.equal(planRouteModels({ plan, cls: "reasoning", stakes: "medium", band: "normal" })[0], "gemini-3.8-flash");
    assert.equal(planRouteModels({ plan, cls: "quick", stakes: "medium", band: "normal" })[0], "gemini-3.8-flash");
  }
});

test("Hemmingway-1 leads friendly chat only when switched on", () => {
  assert.equal(planRouteModels({ plan: "pro", cls: "chat", stakes: "low", band: "normal", hemmingway: true })[0], "hemmingway-1");
  assert.ok(!planRouteModels({ plan: "pro", cls: "chat", stakes: "low", band: "normal" }).includes("hemmingway-1"));
});

test("Starter scripts by need: Sonnet when high stakes, GLM 5.3 otherwise", () => {
  assert.equal(planRouteModels({ plan: "starter", cls: "script", stakes: "high", band: "normal" })[0], "sonnet-5.5");
  assert.equal(planRouteModels({ plan: "starter", cls: "script", stakes: "medium", band: "normal" })[0], "glm-5.3");
  assert.equal(planRouteModels({ plan: "starter", cls: "strategy", stakes: "high", band: "normal" })[0], "gemini-3.8-flash");
});

test("Pro reaches Opus when stakes are high; Sol is its strategy fallback", () => {
  assert.equal(planRouteModels({ plan: "pro", cls: "script", stakes: "medium", band: "normal" })[0], "sonnet-5.5");
  assert.equal(planRouteModels({ plan: "pro", cls: "script", stakes: "high", band: "normal" })[0], "opus-5.5");
  const strategy = planRouteModels({ plan: "pro", cls: "strategy", stakes: "medium", band: "normal" });
  assert.equal(strategy[0], "sonnet-5.5");
  assert.ok(strategy.includes("gpt-6.1-sol"));
  assert.equal(planRouteModels({ plan: "pro", cls: "strategy", stakes: "high", band: "normal" })[0], "opus-5.5");
});

test("Premium uses Opus often and never Sol for strategy", () => {
  assert.equal(planRouteModels({ plan: "premium", cls: "script", stakes: "medium", band: "normal" })[0], "opus-5.5");
  for (const stakes of ROUTE_STAKES) {
    for (const band of POOL_BANDS) {
      assert.ok(!planRouteModels({ plan: "premium", cls: "strategy", stakes, band }).includes("gpt-6.1-sol"));
    }
  }
});

test("a low pool moves to cheaper models; a critical pool goes to DeepSeek V4.1 Flash", () => {
  const low = planRouteModels({ plan: "premium", cls: "script", stakes: "high", band: "low" });
  assert.ok(!low.includes("opus-5.5") && !low.includes("sonnet-5.5"));
  for (const plan of PLAN_IDS) {
    for (const cls of ROUTE_CLASSES) {
      if (cls === "chat") continue;
      assert.equal(planRouteModels({ plan, cls, stakes: "high", band: "critical" })[0], "deepseek-v4.1-flash");
    }
  }
});

test("poolBand: < 25% left is low, < 10% is critical, the tighter of today and month wins", () => {
  assert.equal(poolBand(100, 100), "normal");
  assert.equal(poolBand(25, 90), "normal");
  assert.equal(poolBand(24, 90), "low");
  assert.equal(poolBand(90, 10), "low");
  assert.equal(poolBand(9, 90), "critical");
  assert.equal(poolBand(0, 0), "critical");
});

test("routeClassForLabels: web questions in chat go to the reasoning route", () => {
  assert.equal(routeClassForLabels({ task: "chat", needsWeb: true }), "reasoning");
  assert.equal(routeClassForLabels({ task: "chat", needsWeb: false }), "chat");
  assert.equal(routeClassForLabels({ task: "quick", needsWeb: true }), "reasoning");
  assert.equal(routeClassForLabels({ task: "script", needsWeb: true }), "script");
});

test("Best is only the top models, and prices match the ADR", () => {
  assert.deepEqual([...BEST_MODEL_IDS].sort(), ["gpt-6.1-sol", "opus-5.5"]);
  for (const cls of ROUTE_CLASSES) {
    const ids = bestRouteModels(cls);
    assert.ok(ids.length > 0);
    for (const id of ids) assert.ok(BEST_MODEL_IDS.includes(id));
  }
  assert.equal(bestRouteModels("script")[0], "opus-5.5");
  assert.equal(bestRouteModels("reasoning")[0], "gpt-6.1-sol");
  assert.deepEqual(BEST_PRICES, { small: 2, metadata: 3, main: 5, research: 10, produce: 15, produceVoice: 20 });
});

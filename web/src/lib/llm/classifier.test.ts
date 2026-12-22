import assert from "node:assert/strict";
import test from "node:test";
import {
  JEV_DEFAULT_MODEL,
  classifyForRouting,
  defaultRouterClassifier,
  heuristicClassifier,
  jevClassifier,
  parseJevAnswers,
  type RouterClassifier,
} from "./classifier.ts";

function jevResponse(answers: Record<string, unknown>) {
  return new Response(
    JSON.stringify({ id: "gen-dec-1", model: "typesafe/jev-1.13-20260917", provider: "TypeSafe", answers, usage: { input_tokens: 300, output_tokens: 20, cost: 0.00001 } }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

test("Jev gets the System One request: model, state and typed questions", async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const jev = jevClassifier({
    apiKey: "or-key",
    fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
      seen = { url: String(url), init: init! };
      return jevResponse({
        task: { type: "choice", choice: { script: 0.82, creative: 0.1, strategy: 0.04, chat: 0.03, quick: 0.01 } },
        stakes: { type: "choice", choice: { low: 0.1, medium: 0.2, high: 0.7 } },
        needs_web: { type: "noul", noul: 0.12 },
      });
    }) as typeof fetch,
  });
  const labels = await jev.classify("Write the hook for my channel relaunch video");
  assert.equal(seen!.url, "https://openrouter.ai/api/v1/systemone");
  assert.equal((seen!.init.headers as Record<string, string>).Authorization, "Bearer or-key");
  const body = JSON.parse(String(seen!.init.body));
  assert.equal(body.model, JEV_DEFAULT_MODEL);
  assert.equal(body.state, "Write the hook for my channel relaunch video");
  assert.equal(body.questions.task.type, "choice");
  assert.deepEqual(Object.keys(body.questions.task.criteria).sort(), ["chat", "creative", "quick", "script", "strategy"]);
  assert.deepEqual(Object.keys(body.questions.stakes.criteria).sort(), ["high", "low", "medium"]);
  assert.equal(body.questions.needs_web.type, "noul");
  assert.deepEqual(body.provider, { data_collection: "deny", zdr: true }, "creator text only goes to no-retention endpoints");
  assert.deepEqual(labels, { task: "script", stakes: "high", needsWeb: false, confidence: 0.82, source: "jev", costUsd: 0.00001 });
});

test("Jev labels carry no cost when the response has no usable usage.cost", async () => {
  for (const usage of [undefined, {}, { cost: "0.1" }, { cost: -1 }]) {
    const jev = jevClassifier({
      apiKey: "k",
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            answers: { task: { type: "choice", choice: { quick: 0.9, chat: 0.1 } } },
            ...(usage ? { usage } : {}),
          }),
        )) as typeof fetch,
    });
    const labels = await jev.classify("thanks!");
    assert.equal(labels.costUsd, undefined, JSON.stringify(usage));
  }
});

test("Jev answers are parsed in either choice shape", () => {
  const labels = parseJevAnswers({
    task: { type: "choice", choice: "strategy", probabilities: { strategy: 0.71, chat: 0.29 } },
    stakes: { type: "choice", choice: "medium", probability: 0.66 },
    needs_web: { type: "noul", noul: 0.9 },
  });
  assert.deepEqual(labels, { task: "strategy", stakes: "medium", needsWeb: true, confidence: 0.71, source: "jev" });
});

test("low confidence goes to the plan's normal route (chat, medium stakes)", () => {
  const labels = parseJevAnswers({
    task: { type: "choice", choice: { script: 0.34, creative: 0.33, chat: 0.33 } },
    stakes: { type: "choice", choice: { low: 0.4, high: 0.35, medium: 0.25 } },
    needs_web: { type: "noul", noul: 0.2 },
  });
  assert.equal(labels?.task, "chat");
  assert.equal(labels?.stakes, "medium");
});

test("a malformed Jev answer is rejected so the heuristic answers", () => {
  assert.equal(parseJevAnswers({}), null);
  assert.equal(parseJevAnswers({ task: { type: "choice", choice: { banana: 1 } } }), null);
});

test("a slow Jev never holds the call longer than the timeout", async () => {
  const slow: RouterClassifier = {
    name: "jev",
    classify: () => new Promise(() => undefined),
  };
  const started = Date.now();
  const labels = await classifyForRouting("Give me 10 title ideas", { classifier: slow, timeoutMs: 50 });
  assert.ok(Date.now() - started < 500);
  assert.equal(labels.source, "heuristic");
  assert.equal(labels.task, "creative");
});

test("a failing Jev falls back to the heuristic", async () => {
  const jev = jevClassifier({ apiKey: "k", fetchImpl: (async () => new Response("no", { status: 402 })) as typeof fetch });
  const labels = await classifyForRouting("Why are my views dropping this month?", { classifier: jev, timeoutMs: 500 });
  assert.equal(labels.source, "heuristic");
  assert.equal(labels.task, "strategy");
});

test("no OpenRouter key means no Jev and no network call", () => {
  const saved = { key: process.env.OPENROUTER_API_KEY, off: process.env.TEAL_JEV };
  try {
    delete process.env.OPENROUTER_API_KEY;
    assert.equal(defaultRouterClassifier(), null);
    process.env.OPENROUTER_API_KEY = "k";
    assert.equal(defaultRouterClassifier()?.name, "jev");
    process.env.TEAL_JEV = "0";
    assert.equal(defaultRouterClassifier(), null);
  } finally {
    if (saved.key === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = saved.key;
    if (saved.off === undefined) delete process.env.TEAL_JEV;
    else process.env.TEAL_JEV = saved.off;
  }
});

test("heuristic labels the common creator asks", async () => {
  const h = heuristicClassifier();
  assert.equal((await h.classify("Write a punchier hook for the intro")).task, "script");
  assert.equal((await h.classify("Brainstorm thumbnail ideas")).task, "creative");
  assert.equal((await h.classify("Should I pivot my niche to finance? Big decision")).task, "strategy");
  assert.equal((await h.classify("Should I pivot my niche to finance? Big decision")).stakes, "high");
  assert.equal((await h.classify("thanks!")).task, "quick");
  assert.equal((await h.classify("thanks!")).stakes, "low");
  assert.equal((await h.classify("How are you feeling about my last upload?")).task, "chat");
  assert.equal((await h.classify("What's trending in tech news this week?")).needsWeb, true);
  assert.equal((await h.classify("Brainstorm thumbnail ideas")).needsWeb, false);
});

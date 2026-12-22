import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { completeJson } from "./complete.ts";
import { withHouseStyle } from "./house-style.ts";
import { labOptions, readLabChoice, runWithLabModel, writeLabChoice } from "./model-lab.ts";
import { resetDevSpend as resetLlmSpendLedger } from "../metering/ledger.ts";

const KEYS = ["TEAL_MODEL_LAB", "TEAL_MODEL_LAB_PATH", "TEAL_LLM_BUDGET_INR", "DEEPSEEK_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "OPENAI_BASE_URL", "ZAI_API_KEY", "ANTHROPIC_API_KEY", "HEMMINGWAY_API_KEY", "OPENROUTER_API_KEY"];

async function withEnv(overrides: Record<string, string>, run: () => Promise<void>) {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  const dir = mkdtempSync(join(tmpdir(), "teal-lab-"));
  process.env.TEAL_MODEL_LAB_PATH = join(dir, "lab.json");
  process.env.TEAL_LLM_BUDGET_INR = "400";
  Object.assign(process.env, overrides);
  const originalFetch = globalThis.fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    await resetLlmSpendLedger().catch(() => undefined);
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function okResponse(content: string) {
  return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
}

test("lab choice persists and unknown ids fall back to Auto", async () => {
  await withEnv({ TEAL_MODEL_LAB: "1" }, async () => {
    assert.equal(readLabChoice(), "auto");
    assert.equal(writeLabChoice("gpt-6-luna"), "gpt-6-luna");
    assert.equal(readLabChoice(), "gpt-6-luna");
    assert.equal(writeLabChoice("not-a-model"), "auto");
  });
});

test("options show which models have keys (OpenRouter covers slugged models)", async () => {
  await withEnv({ TEAL_MODEL_LAB: "1", DEEPSEEK_API_KEY: "d", OPENROUTER_API_KEY: "r" }, async () => {
    const ready = Object.fromEntries(labOptions().map((option) => [option.id, option.ready]));
    assert.equal(ready["deepseek-v4.1-flash"], true);
    assert.equal(ready["gpt-6-luna"], true);
    assert.equal(ready["hemmingway-1"], false);
  });
});

test("the picked model answers first and is reported; Auto is the fallback", async () => {
  await withEnv({ TEAL_MODEL_LAB: "1", DEEPSEEK_API_KEY: "d", OPENAI_API_KEY: "o" }, async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return okResponse('{"answer":"Leverage your best video."}');
    }) as typeof fetch;
    const { result, answers } = await runWithLabModel("gpt-6-luna", () =>
      completeJson<{ answer: string }>({ system: "s", user: "u", schemaName: "x", task: "doctor" }),
    );
    assert.match(urls[0]!, /api\.openai\.com/);
    assert.equal(answers[0]?.labId, "gpt-6-luna");
    assert.equal(result.answer, "Use your best video.", "doctor output is humanized");
  });
});

test("a failing lab model falls back to Auto and says why", async () => {
  await withEnv({ TEAL_MODEL_LAB: "1", DEEPSEEK_API_KEY: "d", ZAI_API_KEY: "z" }, async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) =>
      String(input).includes("z.ai")
        ? new Response('{"error":"model not found"}', { status: 404 })
        : okResponse('{"ok":true}')) as typeof fetch;
    const { answers } = await runWithLabModel("glm-5.3", () =>
      completeJson({ system: "s", user: "u", schemaName: "x", task: "script" }),
    );
    assert.equal(answers.length, 1);
    assert.equal(answers[0]?.provider, "deepseek");
    assert.match(answers[0]?.labError ?? "", /GLM 5\.3: .*404.*model not found/);
  });
});

test("lab is off outside development unless TEAL_MODEL_LAB=1", async () => {
  await withEnv({ DEEPSEEK_API_KEY: "d", OPENAI_API_KEY: "o" }, async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return okResponse('{"ok":true}');
    }) as typeof fetch;
    await runWithLabModel("gpt-6-luna", () => completeJson({ system: "s", user: "u", schemaName: "x", task: "doctor" }));
    assert.match(urls[0]!, /deepseek/);
  });
});

test("house style reaches prose and chat tasks, not extraction", () => {
  assert.match(withHouseStyle("doctor", "X"), /THINK FIRST[\s\S]*WHAT YOU KNOW ABOUT YOUTUBE[\s\S]*WRITE LIKE A PERSON[\s\S]*FORMAT \(Markdown/);
  assert.match(withHouseStyle("script", "X"), /WRITE LIKE A PERSON/);
  assert.doesNotMatch(withHouseStyle("script", "X"), /FORMAT \(Markdown/);
  assert.equal(withHouseStyle("ask_classify", "X"), "X");
});

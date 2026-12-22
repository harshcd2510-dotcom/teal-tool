import assert from "node:assert/strict";
import test, { after, before, beforeEach, mock } from "node:test";
import { and, asc, eq, gte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { runMetered } from "../metering/context.ts";
import { completeJson } from "./complete.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const saved = { ...process.env };
const KEYS = ["DEEPSEEK_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY", "ZAI_API_KEY", "OPENROUTER_API_KEY", "HEMMINGWAY_API_KEY", "TEAL_PLAN_ROUTING", "TEAL_LLM_TASK_SCRIPT_PROVIDER", "TEAL_JEV", "TEAL_MODEL_LAB"];

before(async () => ({ fixtures, cleanup } = await seedTestFixtures()));
beforeEach(async () => {
  for (const key of KEYS) delete process.env[key];
  process.env.TEAL_MODEL_LAB = "0";
  process.env.TEAL_LLM_BUDGET_OVERRIDE = "1";
  process.env.TEAL_DEFAULT_PLAN = "starter";
  process.env.DEEPSEEK_API_KEY = "sk-test";
  mock.restoreAll();
  await getDb().delete(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
});
after(async () => {
  mock.restoreAll();
  process.env = saved;
  await getDb().delete(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
  await cleanup();
});

function okResponse() {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function recordFetch(handler?: (url: string, body: Record<string, unknown>) => Response | undefined) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ url: String(url), body });
    return handler?.(String(url), body) ?? okResponse();
  });
  return calls;
}

const asCreator = <T>(fn: () => Promise<T>) => runMetered(fixtures.userA.id, fn);

async function useDailyPool(fraction: number, dailyMicros: number) {
  const now = new Date();
  await getDb().insert(schema.aiSpendEvents).values({
    userId: fixtures.userA.id, pool: "usage", provider: "deepseek", model: "m", task: "script", tier: "instant",
    status: "ok", estimatedMicros: Math.round(dailyMicros * fraction), actualMicros: Math.round(dailyMicros * fraction),
    period: now.toISOString().slice(0, 7), day: now.toISOString().slice(0, 10),
  });
}

async function lastNote() {
  const rows = await getDb()
    .select()
    .from(schema.aiSpendEvents)
    .where(eq(schema.aiSpendEvents.userId, fixtures.userA.id))
    .orderBy(asc(schema.aiSpendEvents.createdAt));
  return rows.filter((row) => row.status === "ok").at(-1)?.note ?? "";
}

test("plan routes without keys are skipped and the Auto chain answers", async () => {
  const calls = recordFetch();
  await asCreator(() => completeJson({ system: "s", user: "u", schemaName: "t", task: "script" }));
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /deepseek/);
});

test("a Starter high-stakes script request goes to Sonnet", async () => {
  process.env.ANTHROPIC_API_KEY = "a";
  const calls = recordFetch();
  await asCreator(() =>
    completeJson({ system: "s", user: "ctx", schemaName: "t", task: "doctor", routeText: "Rewrite the hook for my channel relaunch video" }),
  );
  assert.match(calls[0]!.url, /api\.anthropic\.com/);
  assert.equal(calls[0]!.body.model, "claude-sonnet-5-5");
  assert.match(await lastNote(), /plan starter script\/high\/normal/);
});

test("Premium scripts go to Opus; under 25% of today left they step down to a cheaper model", async () => {
  process.env.TEAL_DEFAULT_PLAN = "premium";
  process.env.ANTHROPIC_API_KEY = "a";
  process.env.ZAI_API_KEY = "z";
  let calls = recordFetch();
  await asCreator(() => completeJson({ system: "s", user: "u", schemaName: "t", task: "script" }));
  assert.equal(calls[0]!.body.model, "claude-opus-5-5");

  mock.restoreAll();
  await useDailyPool(0.8, 1_800_000);
  calls = recordFetch();
  await asCreator(() => completeJson({ system: "s", user: "u", schemaName: "t", task: "script" }));
  assert.match(calls[0]!.url, /z\.ai/);
  assert.equal(calls[0]!.body.model, "glm-5.3");
  assert.match(await lastNote(), /\/low/);
});

test("under 10% left everything goes to DeepSeek V4.1 Flash", async () => {
  process.env.TEAL_DEFAULT_PLAN = "premium";
  process.env.ANTHROPIC_API_KEY = "a";
  process.env.ZAI_API_KEY = "z";
  await useDailyPool(0.95, 1_800_000);
  const calls = recordFetch();
  await asCreator(() => completeJson({ system: "s", user: "u", schemaName: "t", task: "script" }));
  assert.match(calls[0]!.url, /deepseek/);
});

test("a failing plan route falls back down the chain", async () => {
  process.env.TEAL_DEFAULT_PLAN = "premium";
  process.env.ANTHROPIC_API_KEY = "a";
  const calls = recordFetch((url) => (url.includes("anthropic") ? new Response("down", { status: 529 }) : undefined));
  const out = await asCreator(() => completeJson<{ ok: boolean }>({ system: "s", user: "u", schemaName: "t", task: "script" }));
  assert.deepEqual(out, { ok: true });
  assert.deepEqual(
    calls.map((call) => call.body.model),
    ["claude-opus-5-5", "claude-sonnet-5-5", "deepseek-flash"],
  );
});

test("a per-task env override wins over the plan table (JR3)", async () => {
  process.env.TEAL_DEFAULT_PLAN = "premium";
  process.env.ANTHROPIC_API_KEY = "a";
  process.env.TEAL_LLM_TASK_SCRIPT_PROVIDER = "deepseek";
  const calls = recordFetch();
  await asCreator(() => completeJson({ system: "s", user: "u", schemaName: "t", task: "script" }));
  assert.match(calls[0]!.url, /deepseek/);
});

test("background (unmetered) calls and TEAL_PLAN_ROUTING=0 keep the Auto chain", async () => {
  process.env.TEAL_DEFAULT_PLAN = "premium";
  process.env.ANTHROPIC_API_KEY = "a";
  let calls = recordFetch();
  await completeJson({ system: "s", user: "u", schemaName: "t", task: "script" });
  assert.match(calls[0]!.url, /deepseek/);

  mock.restoreAll();
  process.env.TEAL_PLAN_ROUTING = "0";
  calls = recordFetch();
  await asCreator(() => completeJson({ system: "s", user: "u", schemaName: "t", task: "script" }));
  assert.match(calls[0]!.url, /deepseek/);
});

test("with an OpenRouter key, Jev labels the chat request and the route follows", async () => {
  const started = new Date();
  process.env.TEAL_DEFAULT_PLAN = "pro";
  process.env.OPENROUTER_API_KEY = "or";
  const calls = recordFetch((url) =>
    url.endsWith("/systemone")
      ? new Response(
          JSON.stringify({
            answers: {
              task: { type: "choice", choice: { strategy: 0.9, chat: 0.1 } },
              stakes: { type: "choice", choice: { high: 0.8, medium: 0.2 } },
              needs_web: { type: "noul", noul: 0.1 },
            },
          }),
        )
      : undefined,
  );
  await asCreator(() =>
    completeJson({ system: "s", user: "ctx", schemaName: "t", task: "doctor", routeText: "What should my channel focus on?" }),
  );
  assert.match(calls[0]!.url, /openrouter\.ai\/api\/v1\/systemone$/);
  assert.match(calls[1]!.url, /openrouter\.ai\/api\/v1\/chat\/completions$/);
  assert.equal(calls[1]!.body.model, "anthropic/claude-opus-5.5");
  assert.match(await lastNote(), /plan pro strategy\/high\/normal · jev/);
  const jev = await getDb()
    .select()
    .from(schema.aiSpendEvents)
    .where(and(eq(schema.aiSpendEvents.note, "jev route"), gte(schema.aiSpendEvents.createdAt, started)));
  assert.equal(jev.length, 1, "the Jev request is metered as system spend");
  assert.equal(jev[0]!.status, "ok");
  // No usage.cost in this response, so the fallback estimate ($0.00003) is recorded.
  assert.ok(Math.abs((jev[0]!.actualMicros ?? 0) - 30) <= 1, String(jev[0]!.actualMicros));
  await getDb().delete(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.id, jev[0]!.id));
});

test("a creator whose pool is used up gets no Jev call (light mode needs no route label)", async () => {
  process.env.TEAL_DEFAULT_PLAN = "starter";
  process.env.OPENROUTER_API_KEY = "or";
  await useDailyPool(1.5, 300_000);
  const calls = recordFetch();
  await asCreator(() => completeJson({ system: "s", user: "ctx", schemaName: "t", task: "doctor", routeText: "What next?" }));
  assert.equal(calls.filter((c) => c.url.endsWith("/systemone")).length, 0);
  assert.ok(calls.length > 0, "the light-mode call itself still runs");
});

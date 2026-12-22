import assert from "node:assert/strict";
import test, { after, before, beforeEach, mock } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { runMetered } from "../metering/context.ts";
import { UsageLimitError } from "../metering/errors.ts";
import { completeJson } from "./complete.ts";
import { withHouseStyle } from "./house-style.ts";
import { resolveRouteChain } from "./routes.ts";
import { estimateTokensFromText, usdCost } from "./spend.ts";
import { usdToMicros } from "../metering/plans.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const saved = { ...process.env };

before(async () => ({ fixtures, cleanup } = await seedTestFixtures()));
beforeEach(async () => {
  process.env.TEAL_LLM_BUDGET_OVERRIDE = "1";
  process.env.TEAL_DEFAULT_PLAN = "starter";
  process.env.DEEPSEEK_API_KEY = "sk-test";
  await getDb().delete(schema.aiSpendEvents).where(inArray(schema.aiSpendEvents.userId, [fixtures.userA.id]));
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

test("a metered call is charged to the creator and settled ok", async () => {
  mock.method(globalThis, "fetch", async () => okResponse());
  const out = await runMetered(fixtures.userA.id, () =>
    completeJson<{ ok: boolean }>({ system: "Return JSON", user: "hi", schemaName: "t", task: "script" }),
  );
  assert.deepEqual(out, { ok: true });
  const rows = await getDb().select().from(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.status, "ok");
  assert.equal(rows[0]!.pool, "usage");
});

test("an exhausted pool refuses heavy tasks before any provider call", async () => {
  let calls = 0;
  mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return okResponse();
  });
  await getDb().insert(schema.aiSpendEvents).values({
    userId: fixtures.userA.id, pool: "usage", provider: "deepseek", model: "m", task: "script", tier: "instant",
    status: "ok", estimatedMicros: 300_000, actualMicros: 300_000,
    period: new Date().toISOString().slice(0, 7), day: new Date().toISOString().slice(0, 10),
  });
  await assert.rejects(
    () => runMetered(fixtures.userA.id, () => completeJson({ system: "s", user: "u", schemaName: "t", task: "script" })),
    (e: unknown) => e instanceof UsageLimitError,
  );
  assert.equal(calls, 0);
});

test("a chat task falls back to light mode on the last cents of the pool", async () => {
  mock.method(globalThis, "fetch", async () => okResponse());
  await getDb().insert(schema.aiSpendEvents).values({
    userId: fixtures.userA.id, pool: "usage", provider: "deepseek", model: "m", task: "script", tier: "instant",
    status: "ok", estimatedMicros: 299_999, actualMicros: 299_999,
    period: new Date().toISOString().slice(0, 7), day: new Date().toISOString().slice(0, 10),
  });
  const out = await runMetered(fixtures.userA.id, () =>
    completeJson<{ ok: boolean }>({ system: "s", user: "u".repeat(4000), schemaName: "t", task: "doctor" }),
  );
  assert.deepEqual(out, { ok: true });
  const rows = await getDb().select().from(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.pool, "light"));
  assert.ok(rows.some((r) => r.userId === fixtures.userA.id && r.status === "ok"));
});

test("light mode doesn't retry the route that just failed", async () => {
  process.env.OPENAI_API_KEY = "sk-test";
  process.env.GEMINI_API_KEY = "sk-test";
  const system = "s";
  const user = "u".repeat(4000);
  const est = (i: number) => {
    const r = resolveRouteChain("doctor", "instant")[i]!;
    return usdToMicros(usdCost({ promptTokens: estimateTokensFromText(`${withHouseStyle("doctor", system)}\n${user}`), completionTokens: r.expectedOutputTokens, inputUsdPerMillion: r.inputUsdPerMillion, outputUsdPerMillion: r.outputUsdPerMillion }));
  };
  const [first, second] = [est(0), est(1)];
  assert.ok(first < second, "test needs the first (cheapest) route to fit where the second doesn't");
  const calls: string[] = [];
  mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(String(url));
    return String(url).includes("deepseek") ? new Response("down", { status: 500 }) : okResponse();
  });
  // Room for the first route (even if its failure is charged at its estimate) but not the second.
  await getDb().insert(schema.aiSpendEvents).values({
    userId: fixtures.userA.id, pool: "usage", provider: "deepseek", model: "m", task: "script", tier: "instant",
    status: "ok", estimatedMicros: 300_000 - first - 1, actualMicros: 300_000 - first - 1,
    period: new Date().toISOString().slice(0, 7), day: new Date().toISOString().slice(0, 10),
  });
  const out = await runMetered(fixtures.userA.id, () =>
    completeJson<{ ok: boolean }>({ system, user, schemaName: "t", task: "doctor" }),
  );
  assert.deepEqual(out, { ok: true });
  assert.equal(calls.filter((u) => u.includes("deepseek")).length, 1);
});

test("light mode falls back to the next cheapest model when the cheapest is down", async () => {
  process.env.OPENAI_API_KEY = "sk-test";
  process.env.GEMINI_API_KEY = "sk-test";
  const calls: string[] = [];
  mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(String(url));
    return String(url).includes("deepseek") ? new Response("down", { status: 503 }) : okResponse();
  });
  await getDb().insert(schema.aiSpendEvents).values({
    userId: fixtures.userA.id, pool: "usage", provider: "deepseek", model: "m", task: "script", tier: "instant",
    status: "ok", estimatedMicros: 300_000, actualMicros: 300_000,
    period: new Date().toISOString().slice(0, 7), day: new Date().toISOString().slice(0, 10),
  });
  const out = await runMetered(fixtures.userA.id, () =>
    completeJson<{ ok: boolean }>({ system: "s", user: "hi", schemaName: "t", task: "doctor" }),
  );
  assert.deepEqual(out, { ok: true });
  assert.ok(calls[0]!.includes("deepseek"));
  assert.ok(calls.some((u) => u.includes("openai")));
  const light = await getDb().select().from(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.pool, "light"));
  assert.ok(light.some((r) => r.userId === fixtures.userA.id && r.status === "ok" && r.provider === "openai"));
});

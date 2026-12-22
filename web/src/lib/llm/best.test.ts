import assert from "node:assert/strict";
import test, { after, before, beforeEach, mock } from "node:test";
import { eq, isNull, and, like } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { runMetered } from "../metering/context.ts";
import { creditBalance, holdCredits } from "../metering/credits.ts";
import { activeBest, bestOffer, bestRefusalMessage, runBest, withBestScope } from "./best.ts";
import { completeJson } from "./complete.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const saved = { ...process.env };
const KEYS = ["DEEPSEEK_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY", "ZAI_API_KEY", "OPENROUTER_API_KEY", "TEAL_PLAN_ROUTING", "TEAL_MODEL_LAB"];

async function reset() {
  const db = getDb();
  await db.delete(schema.creditHolds).where(eq(schema.creditHolds.userId, fixtures.userA.id));
  await db.delete(schema.creditPeriods).where(eq(schema.creditPeriods.userId, fixtures.userA.id));
  await db.delete(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
  await db.delete(schema.aiSpendEvents).where(and(isNull(schema.aiSpendEvents.userId), like(schema.aiSpendEvents.note, "best mode%")));
}

before(async () => ({ fixtures, cleanup } = await seedTestFixtures()));
beforeEach(async () => {
  for (const key of KEYS) delete process.env[key];
  process.env.TEAL_MODEL_LAB = "0";
  process.env.TEAL_LLM_BUDGET_OVERRIDE = "1";
  process.env.TEAL_DEFAULT_PLAN = "starter"; // 50 credits
  process.env.DEEPSEEK_API_KEY = "sk-test";
  process.env.ANTHROPIC_API_KEY = "a";
  mock.restoreAll();
  await reset();
});
after(async () => {
  mock.restoreAll();
  await reset();
  process.env = saved;
  await cleanup();
});

function okResponse() {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function recordFetch(handler?: (url: string) => Response | undefined) {
  const calls: { url: string; model: unknown }[] = [];
  mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), model: init?.body ? JSON.parse(String(init.body)).model : undefined });
    return handler?.(String(url)) ?? okResponse();
  });
  return calls;
}

const ask = () => completeJson<{ ok: boolean }>({ system: "s", user: "u", schemaName: "t", task: "doctor", routeText: "What should I make next?" });
const userRows = () => getDb().select().from(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));

test("Best answers on a top model, charges the credits and leaves the usage pool alone", async () => {
  const calls = recordFetch();
  const run = await runMetered(fixtures.userA.id, () => runBest({ userId: fixtures.userA.id, size: "main", reason: "best:doctor" }, ask));
  assert.equal(run.ok, true);
  assert.ok(run.ok && run.charged);
  assert.equal(calls[0]!.model, "claude-opus-5-5");
  const balance = await creditBalance(fixtures.userA.id);
  assert.equal(balance.used, 5);
  assert.equal(balance.held, 0);
  assert.equal((await userRows()).length, 0, "nothing is charged to the creator's pool");
  const [system] = await getDb()
    .select()
    .from(schema.aiSpendEvents)
    .where(and(isNull(schema.aiSpendEvents.userId), like(schema.aiSpendEvents.note, "best mode%")));
  assert.equal(system?.pool, "system");
  assert.equal(system?.status, "ok");
});

test("when Best models fail, Auto answers on the pool and the credits are refunded", async () => {
  const calls = recordFetch((url) => (url.includes("anthropic") ? new Response("down", { status: 500 }) : undefined));
  const run = await runMetered(fixtures.userA.id, () => runBest({ userId: fixtures.userA.id, size: "main", reason: "best:doctor" }, ask));
  assert.ok(run.ok && !run.charged);
  assert.ok(calls.some((call) => call.url.includes("deepseek")));
  const balance = await creditBalance(fixtures.userA.id);
  assert.equal(balance.used, 0);
  assert.equal(balance.held, 0);
  assert.ok((await userRows()).some((row) => row.pool === "usage" && row.status === "ok"));
});

test("bought credits count toward Best when plan credits are used up", async () => {
  await holdCredits({ userId: fixtures.userA.id, amount: 50, reason: "test" });
  assert.deepEqual(await bestOffer(fixtures.userA.id, "main"), { price: 5, state: "no_credits" });
  await getDb().insert(schema.creditGrants).values({
    userId: fixtures.userA.id, source: "manual", sourceId: `best-${crypto.randomUUID()}`, credits: 10, expiresAt: new Date(Date.now() + 864e5),
  });
  assert.deepEqual(await bestOffer(fixtures.userA.id, "main"), { price: 5, state: "ready" });
  await getDb().delete(schema.creditGrants).where(eq(schema.creditGrants.userId, fixtures.userA.id));
});

test("a Best answer the caller rejects goes to the next model and isn't charged", async () => {
  recordFetch();
  const run = await runMetered(fixtures.userA.id, () =>
    runBest({ userId: fixtures.userA.id, size: "main", reason: "best:doctor" }, () =>
      completeJson<{ ok: boolean }>({
        system: "s", user: "u", schemaName: "t", task: "doctor", routeText: "x",
        accept: (value) => (value as { ok?: unknown }).ok === "never",
        // Auto rejects the same answer too now (no template-worthy answer anywhere): the call throws.
      }).catch(() => null),
    ),
  );
  assert.ok(run.ok && !run.charged);
  assert.equal((await creditBalance(fixtures.userA.id)).used, 0);
});

test("not enough credits refuses before any call", async () => {
  const calls = recordFetch();
  await holdCredits({ userId: fixtures.userA.id, amount: 48, reason: "test" });
  let ran = false;
  const run = await runBest({ userId: fixtures.userA.id, size: "main", reason: "best:doctor" }, async () => {
    ran = true;
  });
  assert.deepEqual(run, { ok: false, refused: "insufficient" });
  assert.equal(ran, false);
  assert.equal(calls.length, 0);
  assert.deepEqual(await bestOffer(fixtures.userA.id, "main"), { price: 5, state: "no_credits" });
  assert.deepEqual(await bestOffer(fixtures.userA.id, "small"), { price: 2, state: "ready" });
});

test("no Best model configured: Best is unavailable and nothing is held", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const run = await runBest({ userId: fixtures.userA.id, size: "small", reason: "best:ask" }, async () => 1);
  assert.deepEqual(run, { ok: false, refused: "unavailable" });
  assert.deepEqual(await bestOffer(fixtures.userA.id, "small"), { price: 2, state: "unavailable" });
  assert.equal((await creditBalance(fixtures.userA.id)).held, 0);
});

test("tasks outside Best stay on Auto and the pool inside a Best run", async () => {
  const calls = recordFetch();
  const run = await runMetered(fixtures.userA.id, () =>
    runBest({ userId: fixtures.userA.id, size: "main", reason: "best:doctor" }, () =>
      completeJson({ system: "s", user: "u", schemaName: "t", task: "kit" }),
    ),
  );
  assert.ok(run.ok && !run.charged, "no Best model answered, so nothing is charged");
  assert.match(calls[0]!.url, /deepseek/);
  assert.equal((await creditBalance(fixtures.userA.id)).used, 0);
});

test("a throwing run refunds and rethrows", async () => {
  recordFetch();
  await assert.rejects(() =>
    runBest({ userId: fixtures.userA.id, size: "main", reason: "best:doctor" }, async () => {
      throw new Error("boom");
    }),
  );
  const balance = await creditBalance(fixtures.userA.id);
  assert.equal(balance.held, 0);
  assert.equal(balance.used, 0);
});

test("a run that didn't deliver the Best answer is refunded", async () => {
  recordFetch();
  const run = await runMetered(fixtures.userA.id, () =>
    runBest({ userId: fixtures.userA.id, size: "main", reason: "best:doctor" }, ask, { delivered: () => false }),
  );
  assert.ok(run.ok && !run.charged);
  assert.equal((await creditBalance(fixtures.userA.id)).used, 0);
});

test("refusals have short copy", () => {
  assert.equal(bestRefusalMessage("insufficient"), "Not enough credits for Best.");
  assert.equal(bestRefusalMessage("unavailable"), "Best isn't available right now.");
});

test("A Best scope upgrades the Best tasks by default, or only the tasks a tool names", async () => {
  const seen = () => (["package", "script", "kit"] as const).map((task) => activeBest(task) != null);
  assert.deepEqual((await withBestScope("user", async () => seen())).value, [true, true, false]);
  assert.deepEqual((await withBestScope("user", async () => seen(), ["package", "kit"])).value, [true, false, true]);
  assert.deepEqual(seen(), [false, false, false]);
});

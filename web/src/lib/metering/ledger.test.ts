import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { LlmBudgetError } from "../llm/types.ts";
import { runMetered } from "./context.ts";
import { UsageLimitError } from "./errors.ts";
import {
  billedImageRenders,
  devSpendSnapshot,
  recordBlocked,
  resetDevSpend,
  poolMode,
  poolStatus,
  recordSettled,
  reserveSpend,
  settleSpend,
} from "./ledger.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const ENV = ["TEAL_LLM_BUDGET_OVERRIDE", "TEAL_LLM_BUDGET_INR", "TEAL_DEFAULT_PLAN"] as const;
const saved: Record<string, string | undefined> = {};
const key = { provider: "deepseek", model: "deepseek-v4.1-flash", task: "script", tier: "instant" } as const;

async function clearEvents() {
  await getDb()
    .delete(schema.aiSpendEvents)
    .where(inArray(schema.aiSpendEvents.userId, [fixtures.userA.id, fixtures.userB.id]));
}

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  for (const k of ENV) saved[k] = process.env[k];
});
beforeEach(async () => {
  process.env.TEAL_LLM_BUDGET_OVERRIDE = "1"; // global ceiling off unless a test turns it on
  process.env.TEAL_DEFAULT_PLAN = "starter"; // $0.30/day, $3/month
  await getDb().update(schema.users).set({ plan: null }).where(eq(schema.users.id, fixtures.userA.id));
  await clearEvents();
});
after(async () => {
  await clearEvents();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await cleanup();
});

test("reserve then settle charges the actual cost to the creator's pool", async () => {
  const now = new Date("2026-09-30T10:00:00Z");
  const r = await runMetered(fixtures.userA.id, () =>
    reserveSpend({ ...key, estimatedUsd: 0.05, promptTokens: 1000 }, now),
  );
  assert.notEqual(r, "cap");
  if (r === "cap") return;
  assert.equal(r.pool, "usage");
  assert.equal(await settleSpend(r.id, { status: "ok", actualUsd: 0.03 }), true);
  assert.equal(await settleSpend(r.id, { status: "ok", actualUsd: 0.03 }), false);
  const status = await poolStatus(fixtures.userA.id, now);
  assert.equal(status.dayLeftPct, 90); // 0.03 of 0.30
});

test("the daily limit refuses with UsageLimitError", async () => {
  const now = new Date("2026-09-30T10:00:00Z");
  await runMetered(fixtures.userA.id, async () => {
    const r = await reserveSpend({ ...key, estimatedUsd: 0.29, promptTokens: 1 }, now);
    assert.notEqual(r, "cap");
    await assert.rejects(
      () => reserveSpend({ ...key, estimatedUsd: 0.02, promptTokens: 1 }, now),
      (e: unknown) => e instanceof UsageLimitError && e.scope === "day",
    );
    await reserveSpend({ ...key, estimatedUsd: 0.01, promptTokens: 1 }, now);
    await assert.rejects(
      () => reserveSpend({ ...key, estimatedUsd: 0.000001, promptTokens: 1 }, now),
      (e: unknown) => e instanceof UsageLimitError && e.scope === "day",
    );
  });
  assert.equal(await poolMode(fixtures.userA.id, "script", now), "blocked");
  assert.equal(await poolMode(fixtures.userA.id, "doctor", now), "light");
});

test("concurrent reservations never pass the daily limit", async () => {
  const now = new Date("2026-09-30T11:00:00Z");
  const results = await runMetered(fixtures.userA.id, () =>
    Promise.allSettled(
      Array.from({ length: 5 }, () => reserveSpend({ ...key, estimatedUsd: 0.1, promptTokens: 1 }, now)),
    ),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 3); // 3 × $0.10 = $0.30
});

test("settlement keeps the reservation's day", async () => {
  const late = new Date("2026-09-30T23:59:59Z");
  const r = await runMetered(fixtures.userA.id, () =>
    reserveSpend({ ...key, estimatedUsd: 0.2, promptTokens: 1 }, late),
  );
  assert.notEqual(r, "cap");
  if (r !== "cap") await settleSpend(r.id, { status: "ok", actualUsd: 0.2 });
  const nextDay = await poolStatus(fixtures.userA.id, new Date("2026-10-01T00:00:05Z"));
  assert.equal(nextDay.dayLeftPct, 100);
});

test("unsettled reservations count at their estimate", async () => {
  const now = new Date("2026-09-30T12:00:00Z");
  await runMetered(fixtures.userA.id, () => reserveSpend({ ...key, estimatedUsd: 0.15, promptTokens: 1 }, now));
  assert.equal((await poolStatus(fixtures.userA.id, now)).dayLeftPct, 50);
});

test("calls without a meter context skip creator pools", async () => {
  const now = new Date("2026-09-30T13:00:00Z");
  const r = await reserveSpend({ ...key, estimatedUsd: 5, promptTokens: 1 }, now);
  assert.notEqual(r, "cap");
  if (r !== "cap") {
    assert.equal(r.pool, "system");
    await settleSpend(r.id, { status: "ok", actualUsd: 0 });
  }
});

test("light mode is capped at $0.10 a day", async () => {
  const now = new Date("2026-09-30T14:00:00Z");
  await runMetered(fixtures.userA.id, async () => {
    await reserveSpend({ ...key, estimatedUsd: 0.3, promptTokens: 1 }, now);
    const light = await reserveSpend({ ...key, task: "doctor", estimatedUsd: 0.09, promptTokens: 1, light: true }, now);
    assert.notEqual(light, "cap");
    if (light !== "cap") assert.equal(light.pool, "light");
    await assert.rejects(
      () => reserveSpend({ ...key, task: "doctor", estimatedUsd: 0.02, promptTokens: 1, light: true }, now),
      (e: unknown) => e instanceof UsageLimitError && e.scope === "light",
    );
  });
});

test("the global ceiling still refuses with LlmBudgetError", async () => {
  delete process.env.TEAL_LLM_BUDGET_OVERRIDE;
  const base = (await devSpendSnapshot()).spentInr;
  process.env.TEAL_LLM_BUDGET_INR = String(base + 1); // ₹1 of room
  await assert.rejects(
    () => reserveSpend({ ...key, estimatedUsd: 1, promptTokens: 1 }), // ≈ ₹88
    (e: unknown) => e instanceof LlmBudgetError && !(e instanceof UsageLimitError),
  );
});

test("recordSettled charges an already-finished call to the creator", async () => {
  const now = new Date("2026-09-30T15:00:00Z");
  await runMetered(fixtures.userA.id, () =>
    recordSettled({ ...key, status: "ok", actualUsd: 0.06, promptTokens: 10, completionTokens: 5, note: "vision" }, now),
  );
  assert.equal((await poolStatus(fixtures.userA.id, now)).dayLeftPct, 80);
});

test("blocked calls cost nothing and only billed renders count toward the image cap", async () => {
  await resetDevSpend();
  const before = (await devSpendSnapshot()).spentInr;
  await recordBlocked({ ...key, estimatedUsd: 3, promptTokens: 1, note: "refused before provider call" });
  assert.equal((await devSpendSnapshot()).spentInr, before);
  const img = { provider: "replicate", model: "xai/grok-imagine-image-2", task: "thumbnail", tier: "instant", promptTokens: 0, completionTokens: 0, note: "r" } as const;
  await recordSettled({ ...img, status: "error", actualUsd: null });
  assert.equal(await billedImageRenders(), 0);
  await recordSettled({ ...img, status: "error", actualUsd: 0.04 });
  await recordSettled({ ...img, status: "ok", actualUsd: 0.04 });
  assert.equal(await billedImageRenders(), 2);
});

test("pool sums past $2,147 don't overflow", async () => {
  const now = new Date("2026-09-30T16:00:00Z");
  const row = { userId: fixtures.userA.id, pool: "usage", provider: "deepseek", model: "m", task: "script", tier: "instant", status: "ok", period: "2026-09", day: "2026-09-30" };
  await getDb().insert(schema.aiSpendEvents).values([
    { ...row, estimatedMicros: 1_200_000_000, actualMicros: 1_200_000_000 },
    { ...row, estimatedMicros: 1_200_000_000, actualMicros: 1_200_000_000 },
  ]);
  const status = await poolStatus(fixtures.userA.id, now);
  assert.equal(status.monthExhausted, true);
  assert.equal(status.monthLeftPct, 0);
});

test("Today shows only what the month still allows", async () => {
  const now = new Date("2026-09-30T16:00:00Z");
  const row = { userId: fixtures.userA.id, pool: "usage", provider: "deepseek", model: "m", task: "script", tier: "instant", status: "ok", period: "2026-09", day: "2026-09-29" };
  await getDb().insert(schema.aiSpendEvents).values({ ...row, estimatedMicros: 2_850_000, actualMicros: 2_850_000 });
  const status = await poolStatus(fixtures.userA.id, now); // starter: $0.15 of the month left, $0.30 day
  assert.equal(status.monthLeftPct, 5);
  assert.equal(status.dayLeftPct, 50);
});

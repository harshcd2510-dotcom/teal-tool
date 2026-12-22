import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { reserveCreditSpend } from "./credit-spend.ts";
import { devSpendSnapshot, poolStatus, resetDevSpend, settleSpend } from "./ledger.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const savedPlan = process.env.TEAL_DEFAULT_PLAN;
const savedOverride = process.env.TEAL_LLM_BUDGET_OVERRIDE;

async function clear() {
  await getDb().delete(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
}

before(async () => ({ fixtures, cleanup } = await seedTestFixtures()));
beforeEach(async () => {
  process.env.TEAL_DEFAULT_PLAN = "starter";
  process.env.TEAL_LLM_BUDGET_OVERRIDE = "1";
  await clear();
  await resetDevSpend();
});
after(async () => {
  await clear();
  if (savedPlan === undefined) delete process.env.TEAL_DEFAULT_PLAN;
  else process.env.TEAL_DEFAULT_PLAN = savedPlan;
  if (savedOverride === undefined) delete process.env.TEAL_LLM_BUDGET_OVERRIDE;
  else process.env.TEAL_LLM_BUDGET_OVERRIDE = savedOverride;
  await cleanup();
});

test("credit-paid spend is attributed to the creator but stays out of the usage pool", async () => {
  const now = new Date();
  const id = await reserveCreditSpend({
    userId: fixtures.userA.id,
    provider: "openai",
    model: "gpt-image-2.5-flare",
    task: "thumbnail",
    estimatedUsd: 0.07,
    note: "best thumbnail",
  });
  assert.ok(id);
  assert.equal(await settleSpend(id!, { status: "ok", actualUsd: 0.07 }), true);
  const [row] = await getDb().select().from(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.id, id!));
  assert.equal(row!.pool, "credits");
  assert.equal(row!.userId, fixtures.userA.id);
  const pool = await poolStatus(fixtures.userA.id, now);
  assert.equal(pool.monthLeftPct, 100);
  assert.equal(pool.dayLeftPct, 100);
  // The dev ceiling still sees it.
  assert.ok((await devSpendSnapshot()).spentInr > 0);
});

test("concurrent credit-paid reservations can't overshoot the dev ceiling together", async () => {
  delete process.env.TEAL_LLM_BUDGET_OVERRIDE;
  const savedCap = process.env.TEAL_LLM_BUDGET_INR;
  const savedRate = process.env.TEAL_USD_INR;
  process.env.TEAL_LLM_BUDGET_INR = "10";
  process.env.TEAL_USD_INR = "100";
  try {
    // Room for exactly one $0.07 (₹7) render under ₹10.
    const ids = await Promise.all(
      [1, 2, 3, 4].map(() =>
        reserveCreditSpend({ userId: fixtures.userA.id, provider: "openai", model: "flare", task: "thumbnail", estimatedUsd: 0.07, note: "best thumbnail" }),
      ),
    );
    assert.equal(ids.filter(Boolean).length, 1);
  } finally {
    if (savedCap === undefined) delete process.env.TEAL_LLM_BUDGET_INR;
    else process.env.TEAL_LLM_BUDGET_INR = savedCap;
    if (savedRate === undefined) delete process.env.TEAL_USD_INR;
    else process.env.TEAL_USD_INR = savedRate;
  }
});

test("credit-paid spend is refused when the dev ceiling is used up", async () => {
  delete process.env.TEAL_LLM_BUDGET_OVERRIDE;
  const savedCap = process.env.TEAL_LLM_BUDGET_INR;
  process.env.TEAL_LLM_BUDGET_INR = "0";
  try {
    const id = await reserveCreditSpend({
      userId: fixtures.userA.id,
      provider: "openai",
      model: "gpt-image-2.5-flare",
      task: "thumbnail",
      estimatedUsd: 0.07,
      note: "best thumbnail",
    });
    assert.equal(id, null);
  } finally {
    if (savedCap === undefined) delete process.env.TEAL_LLM_BUDGET_INR;
    else process.env.TEAL_LLM_BUDGET_INR = savedCap;
  }
});

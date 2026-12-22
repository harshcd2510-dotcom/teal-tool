import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { usageView } from "./usage-view.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const saved = process.env.TEAL_DEFAULT_PLAN;
const now = new Date("2026-09-30T09:00:00Z");

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  process.env.TEAL_DEFAULT_PLAN = "pro"; // $9/month, $0.90/day, 300 credits
  const base = { userId: fixtures.userA.id, pool: "usage", provider: "deepseek", model: "m", tier: "instant", status: "ok", period: "2026-09", day: "2026-09-30" };
  await getDb().insert(schema.aiSpendEvents).values([
    { ...base, task: "script", estimatedMicros: 450_000, actualMicros: 450_000 },
    { ...base, task: "doctor", estimatedMicros: 90_000, actualMicros: 90_000 },
  ]);
});
after(async () => {
  const db = getDb();
  await db.delete(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
  await db.delete(schema.creditPeriods).where(eq(schema.creditPeriods.userId, fixtures.userA.id));
  if (saved === undefined) delete process.env.TEAL_DEFAULT_PLAN;
  else process.env.TEAL_DEFAULT_PLAN = saved;
  await cleanup();
});

test("usage view shows percent left, credits and used sections largest first", async () => {
  const view = await usageView(fixtures.userA.id, now);
  assert.equal(view.plan, "pro");
  assert.equal(view.dayLeftPct, 40); // 0.54 of 0.90 used
  assert.equal(view.monthLeftPct, 94); // 0.54 of 9.00
  assert.deepEqual(view.credits, { left: 300, granted: 300, bought: 0 });
  assert.deepEqual(view.sections, [
    { id: "scripts", label: "Scripts", pctOfMonth: 5 },
    { id: "chat", label: "Chat", pctOfMonth: 1 },
  ]);
});

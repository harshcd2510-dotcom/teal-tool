import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { produceBlockedMessage } from "./produce-gate.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const saved = process.env.TEAL_DEFAULT_PLAN;
before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  process.env.TEAL_DEFAULT_PLAN = "starter";
});
after(async () => {
  await getDb().delete(schema.aiSpendEvents).where(eq(schema.aiSpendEvents.userId, fixtures.userA.id));
  if (saved === undefined) delete process.env.TEAL_DEFAULT_PLAN;
  else process.env.TEAL_DEFAULT_PLAN = saved;
  await cleanup();
});

test("Produce is allowed with pool left and refused once today's pool is used", async () => {
  const now = new Date("2026-09-30T09:00:00Z");
  assert.equal(await produceBlockedMessage(fixtures.userA.id, now), null);
  await getDb().insert(schema.aiSpendEvents).values({
    userId: fixtures.userA.id, pool: "usage", provider: "deepseek", model: "m", task: "script", tier: "instant",
    status: "ok", estimatedMicros: 300_000, actualMicros: 300_000, period: "2026-09", day: "2026-09-30",
  });
  assert.equal(await produceBlockedMessage(fixtures.userA.id, now), "You've used today's usage. It resets at midnight UTC.");
});

test("without a plan, Produce asks the creator to choose one", async () => {
  process.env.TEAL_DEFAULT_PLAN = "none";
  try {
    assert.equal(await produceBlockedMessage(fixtures.userB.id), "AI features are turned off on this install (TEAL_DEFAULT_PLAN=none).");
  } finally {
    process.env.TEAL_DEFAULT_PLAN = "starter";
  }
});

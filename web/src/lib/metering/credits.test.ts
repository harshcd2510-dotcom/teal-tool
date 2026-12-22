import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { chargeHold, creditBalance, holdCredits, refundHold, refundStaleHolds } from "./credits.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const saved = process.env.TEAL_DEFAULT_PLAN;
const now = new Date("2026-09-30T10:00:00Z");

async function reset() {
  const db = getDb();
  await db.delete(schema.creditHolds).where(eq(schema.creditHolds.userId, fixtures.userA.id));
  await db.delete(schema.creditPeriods).where(eq(schema.creditPeriods.userId, fixtures.userA.id));
}

before(async () => ({ fixtures, cleanup } = await seedTestFixtures()));
beforeEach(async () => {
  process.env.TEAL_DEFAULT_PLAN = "starter"; // 50 credits, clips up to 35
  await reset();
});
after(async () => {
  await reset();
  if (saved === undefined) delete process.env.TEAL_DEFAULT_PLAN;
  else process.env.TEAL_DEFAULT_PLAN = saved;
  await cleanup();
});

test("a new period grants the plan's credits", async () => {
  assert.deepEqual(await creditBalance(fixtures.userA.id, now), { granted: 50, used: 0, held: 0, left: 50, clipLeft: 35, bought: 0, spendable: 50 });
});

test("hold, charge and refund move credits", async () => {
  const a = await holdCredits({ userId: fixtures.userA.id, amount: 4, reason: "best thumbnail" }, now);
  assert.ok("holdId" in a);
  assert.equal((await creditBalance(fixtures.userA.id, now)).left, 46);
  assert.equal(await chargeHold(a.holdId), true);
  const b = await holdCredits({ userId: fixtures.userA.id, amount: 4, reason: "best thumbnail" }, now);
  assert.ok("holdId" in b);
  assert.equal(await refundHold(b.holdId), true);
  assert.deepEqual(await creditBalance(fixtures.userA.id, now), { granted: 50, used: 4, held: 0, left: 46, clipLeft: 35, bought: 0, spendable: 46 });
});

test("charge and refund are idempotent", async () => {
  const h = await holdCredits({ userId: fixtures.userA.id, amount: 5, reason: "best mode" }, now);
  assert.ok("holdId" in h);
  assert.equal(await chargeHold(h.holdId), true);
  assert.equal(await chargeHold(h.holdId), false);
  assert.equal(await refundHold(h.holdId), false);
  assert.equal((await creditBalance(fixtures.userA.id, now)).used, 5);
});

test("holds refuse past the balance and past the 70% clip cap", async () => {
  const clip = await holdCredits({ userId: fixtures.userA.id, amount: 36, isClip: true, reason: "clip" }, now);
  assert.deepEqual(clip, { refused: "clip_cap" });
  const big = await holdCredits({ userId: fixtures.userA.id, amount: 51, reason: "x" }, now);
  assert.deepEqual(big, { refused: "insufficient" });
});

test("concurrent holds never overdraw", async () => {
  const results = await Promise.all(
    Array.from({ length: 6 }, () => holdCredits({ userId: fixtures.userA.id, amount: 10, reason: "x" }, now)),
  );
  assert.equal(results.filter((r) => "holdId" in r).length, 5);
  assert.equal((await creditBalance(fixtures.userA.id, now)).left, 0);
});

test("holds left open over 6 hours are refunded; recent ones stay held", async () => {
  const old = await holdCredits({ userId: fixtures.userA.id, amount: 15, reason: "best:produce" }, now);
  const fresh = await holdCredits({ userId: fixtures.userA.id, amount: 4, reason: "best thumbnail" }, now);
  assert.ok("holdId" in old && "holdId" in fresh);
  await getDb()
    .update(schema.creditHolds)
    .set({ createdAt: new Date(Date.now() - 7 * 3_600_000) })
    .where(eq(schema.creditHolds.id, old.holdId));
  assert.equal(await refundStaleHolds(), 1);
  assert.equal((await creditBalance(fixtures.userA.id, now)).left, 46);
  assert.equal(await chargeHold(old.holdId), false, "a late finish can't charge a refunded hold");
  assert.equal(await chargeHold(fresh.holdId), true);
});

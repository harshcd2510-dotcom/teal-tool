import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { chargeHold, creditBalance, grantCredits, holdCredits, raisePlanGrant, refundHold, revokeGrant } from "./credits.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const saved = process.env.TEAL_DEFAULT_PLAN;
const now = new Date("2026-10-05T10:00:00Z");
const inAYear = new Date("2027-10-05T10:00:00Z");
let user: string;

async function reset() {
  const db = getDb();
  await db.delete(schema.creditHolds).where(eq(schema.creditHolds.userId, user));
  await db.delete(schema.creditGrants).where(eq(schema.creditGrants.userId, user));
  await db.delete(schema.creditPeriods).where(eq(schema.creditPeriods.userId, user));
}

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  user = fixtures.userA.id;
});
beforeEach(async () => {
  process.env.TEAL_DEFAULT_PLAN = "starter"; // 50 plan credits, clips up to 35
  await reset();
});
after(async () => {
  await reset();
  if (saved === undefined) delete process.env.TEAL_DEFAULT_PLAN;
  else process.env.TEAL_DEFAULT_PLAN = saved;
  await cleanup();
});

const grant = (sourceId: string, credits: number, expiresAt = inAYear) =>
  grantCredits({ userId: user, source: "pack", sourceId: `${user}-${sourceId}`, credits, expiresAt });

test("a grant shows as bought credits and is idempotent per source", async () => {
  assert.equal(await grant("o1", 100), true);
  assert.equal(await grant("o1", 100), false);
  const b = await creditBalance(user, now);
  assert.equal(b.bought, 100);
  assert.equal(b.left, 50, "plan credits stay separate");
});

test("holds spend plan credits first, then the soonest-expiring grant", async () => {
  await grant("late", 100, inAYear);
  await grant("soon", 20, new Date("2027-01-01T00:00:00Z"));
  const h = await holdCredits({ userId: user, amount: 60, reason: "x" }, now);
  assert.ok("holdId" in h);
  const b = await creditBalance(user, now);
  assert.equal(b.left, 0);
  assert.equal(b.bought, 110);
  const grants = await getDb().select().from(schema.creditGrants).where(eq(schema.creditGrants.userId, user));
  assert.equal(grants.find((g) => g.sourceId.endsWith("soon"))!.held, 10);
  assert.equal(grants.find((g) => g.sourceId.endsWith("late"))!.held, 0);

  assert.equal(await chargeHold(h.holdId), true);
  assert.equal(await chargeHold(h.holdId), false);
  const after = await creditBalance(user, now);
  assert.deepEqual(after, { granted: 50, used: 50, held: 0, left: 0, clipLeft: 35, bought: 110, spendable: 110 });
  const soon = (await getDb().select().from(schema.creditGrants).where(and(eq(schema.creditGrants.userId, user), eq(schema.creditGrants.sourceId, `${user}-soon`))))[0]!;
  assert.deepEqual({ used: soon.used, held: soon.held }, { used: 10, held: 0 });
});

test("refund returns both parts", async () => {
  await grant("o1", 100);
  const h = await holdCredits({ userId: user, amount: 70, reason: "x" }, now);
  assert.ok("holdId" in h);
  assert.equal(await refundHold(h.holdId), true);
  const b = await creditBalance(user, now);
  assert.deepEqual({ left: b.left, bought: b.bought, used: b.used }, { left: 50, bought: 100, used: 0 });
});

test("clips past the 70% cap use bought credits; the cap only counts plan credits", async () => {
  const none = await holdCredits({ userId: user, amount: 40, isClip: true, reason: "clip" }, now);
  assert.deepEqual(none, { refused: "clip_cap" });
  await grant("o1", 100);
  const h = await holdCredits({ userId: user, amount: 40, isClip: true, reason: "clip" }, now);
  assert.ok("holdId" in h);
  const b = await creditBalance(user, now);
  assert.equal(b.clipLeft, 0, "35 plan credits went to the clip");
  assert.equal(b.left, 15);
  assert.equal(b.bought, 95);
});

test("expired and revoked grants don't count or spend", async () => {
  await grant("old", 100, new Date("2026-10-01T00:00:00Z"));
  assert.equal((await creditBalance(user, now)).bought, 0);
  assert.deepEqual(await holdCredits({ userId: user, amount: 60, reason: "x" }, now), { refused: "insufficient" });
  await grant("o2", 30);
  const h = await holdCredits({ userId: user, amount: 60, reason: "x" }, now);
  assert.ok("holdId" in h);
  await chargeHold(h.holdId);
  await revokeGrant("pack", `${user}-o2`, now);
  assert.equal((await creditBalance(user, now)).bought, 0);
});

test("raisePlanGrant lifts this month's plan credits on upgrade, never lowers them", async () => {
  await creditBalance(user, now); // creates the row at 50
  await raisePlanGrant(user, "pro", now);
  assert.equal((await creditBalance(user, now)).granted, 300);
  await raisePlanGrant(user, "starter", now);
  assert.equal((await creditBalance(user, now)).granted, 300);
});

test("concurrent holds across plan and bought credits never overdraw", async () => {
  await grant("o1", 30);
  const results = await Promise.all(
    Array.from({ length: 10 }, () => holdCredits({ userId: user, amount: 10, reason: "x" }, now)),
  );
  assert.equal(results.filter((r) => "holdId" in r).length, 8);
  const b = await creditBalance(user, now);
  assert.deepEqual({ left: b.left, bought: b.bought }, { left: 0, bought: 0 });
});

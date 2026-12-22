import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { defaultPlan, planForUser } from "./plan.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const saved = process.env.TEAL_DEFAULT_PLAN;

before(async () => ({ fixtures, cleanup } = await seedTestFixtures()));
after(async () => {
  if (saved === undefined) delete process.env.TEAL_DEFAULT_PLAN;
  else process.env.TEAL_DEFAULT_PLAN = saved;
  await cleanup();
});

test("defaultPlan reads TEAL_DEFAULT_PLAN and falls back to premium", () => {
  process.env.TEAL_DEFAULT_PLAN = "pro";
  assert.equal(defaultPlan(), "pro");
  process.env.TEAL_DEFAULT_PLAN = "gold";
  assert.equal(defaultPlan(), "premium");
  delete process.env.TEAL_DEFAULT_PLAN;
  assert.equal(defaultPlan(), "premium");
});

test("planForUser uses user.plan, else the default, and ignores unknown values", async () => {
  process.env.TEAL_DEFAULT_PLAN = "pro";
  const db = getDb();
  await db.update(schema.users).set({ plan: null }).where(eq(schema.users.id, fixtures.userA.id));
  assert.equal(await planForUser(fixtures.userA.id), "pro");
  await db.update(schema.users).set({ plan: "premium" }).where(eq(schema.users.id, fixtures.userA.id));
  assert.equal(await planForUser(fixtures.userA.id), "premium");
  await db.update(schema.users).set({ plan: "legacy-gold" }).where(eq(schema.users.id, fixtures.userA.id));
  assert.equal(await planForUser(fixtures.userA.id), "pro");
});

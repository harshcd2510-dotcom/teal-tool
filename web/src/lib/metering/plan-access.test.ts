import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { planAccessForUser } from "./plan.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const saved = { plan: process.env.TEAL_DEFAULT_PLAN, comp: process.env.TEAL_COMP_EMAILS, env: process.env.NODE_ENV };
const env = process.env as Record<string, string | undefined>;

function restore(key: string, value: string | undefined) {
  if (value === undefined) delete env[key];
  else env[key] = value;
}

before(async () => ({ fixtures, cleanup } = await seedTestFixtures()));
beforeEach(async () => {
  delete env.TEAL_DEFAULT_PLAN;
  delete env.TEAL_COMP_EMAILS;
  env.NODE_ENV = "test";
  await getDb().update(schema.users).set({ plan: null }).where(eq(schema.users.id, fixtures.userA.id));
});
after(async () => {
  restore("TEAL_DEFAULT_PLAN", saved.plan);
  restore("TEAL_COMP_EMAILS", saved.comp);
  restore("NODE_ENV", saved.env);
  await cleanup();
});

test("a subscription plan always gives access", async () => {
  env.NODE_ENV = "production";
  await getDb().update(schema.users).set({ plan: "pro" }).where(eq(schema.users.id, fixtures.userA.id));
  assert.equal(await planAccessForUser(fixtures.userA.id), "pro");
});


test("TEAL_DEFAULT_PLAN=none turns AI off; otherwise everyone gets the default", async () => {
  env.NODE_ENV = "production";
  assert.equal(await planAccessForUser(fixtures.userA.id), "premium");
  env.TEAL_DEFAULT_PLAN = "none";
  assert.equal(await planAccessForUser(fixtures.userA.id), null);
});


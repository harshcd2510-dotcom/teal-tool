import assert from "node:assert/strict";
import test, { after, before, beforeEach, mock } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { creditBalance, holdCredits } from "@/lib/metering/credits";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let askChannelDoctor: typeof import("@/app/analytics/doctor-actions").askChannelDoctor;
const saved = { ...process.env };

async function resetCredits() {
  const db = getDb();
  await db.delete(schema.creditHolds).where(eq(schema.creditHolds.userId, fixtures.userA.id));
  await db.delete(schema.creditPeriods).where(eq(schema.creditPeriods.userId, fixtures.userA.id));
}

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  mock.module("next/cache", { namedExports: { revalidatePath: () => {} } });
  mock.module("@/auth", {
    namedExports: {
      auth: async () => {
        const { getMockSessionUser } = await import("@/test/mock-auth-state.ts");
        const user = getMockSessionUser();
        return user ? { user } : null;
      },
    },
  });
  ({ askChannelDoctor } = await import("@/app/analytics/doctor-actions"));
});
beforeEach(async () => {
  process.env.TEAL_DEFAULT_PLAN = "starter";
  process.env.TEAL_MODEL_LAB = "0";
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.OPENAI_API_KEY;
  await resetCredits();
});
after(async () => {
  await resetCredits();
  process.env = saved;
  await cleanup();
});

function form(best: boolean) {
  const data = new FormData();
  data.set("question", "What should I make next?");
  data.set("memory", "on");
  if (best) data.set("best", "1");
  return data;
}

test("Best with too few credits is refused before anything runs", async () => {
  process.env.ANTHROPIC_API_KEY = "a";
  setMockSessionUser({ id: fixtures.userA.id });
  await holdCredits({ userId: fixtures.userA.id, amount: 48, reason: "test" });
  const state = await askChannelDoctor(null, form(true));
  assert.equal(state.error, "Not enough credits for Best.");
  assert.deepEqual(state.best, { price: 5, state: "no_credits" });
  assert.equal((await creditBalance(fixtures.userA.id)).held, 48);
});

test("Best without a Best model says so and holds nothing", async () => {
  setMockSessionUser({ id: fixtures.userA.id });
  const state = await askChannelDoctor(null, form(true));
  assert.equal(state.error, "Best isn't available right now.");
  assert.equal((await creditBalance(fixtures.userA.id)).held, 0);
});

import assert from "node:assert/strict";
import test, { after, before, beforeEach, mock } from "node:test";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { setMockSessionUser } from "@/test/mock-auth-state.ts";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { creditBalance, holdCredits } from "@/lib/metering/credits";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
let askOnVideo: typeof import("@/app/videos/ask-actions").askOnVideo;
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
  ({ askOnVideo } = await import("@/app/videos/ask-actions"));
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
  data.set("videoId", "no-such-video");
  data.set("prompt", "Make the title punchier");
  data.set("tab", "thumbnail");
  if (best) data.set("best", "1");
  return data;
}

test("Best with too few credits is refused and keeps the prompt", async () => {
  process.env.ANTHROPIC_API_KEY = "a";
  setMockSessionUser({ id: fixtures.userA.id });
  await holdCredits({ userId: fixtures.userA.id, amount: 49, reason: "test" });
  const state = await askOnVideo(null, form(true));
  assert.equal(state?.error, "Not enough credits for Best.");
  assert.equal(state?.keepPrompt, true);
  assert.deepEqual(state?.best, { price: 2, state: "no_credits" });
});

test("a Best ask that changes nothing is refunded", async () => {
  process.env.ANTHROPIC_API_KEY = "a";
  setMockSessionUser({ id: fixtures.userA.id });
  const state = await askOnVideo(null, form(true));
  assert.equal(state?.error, "Video not found.");
  const balance = await creditBalance(fixtures.userA.id);
  assert.equal(balance.held, 0);
  assert.equal(balance.used, 0);
  assert.deepEqual(state?.best, { price: 2, state: "ready" });
});

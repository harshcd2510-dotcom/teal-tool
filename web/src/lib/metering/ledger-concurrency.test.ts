import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";
import { LlmBudgetError } from "../llm/types.ts";
import { runMetered } from "./context.ts";
import { UsageLimitError } from "./errors.ts";
import { devSpendSnapshot, poolMode, poolStatus, reserveSpend, resetDevSpend, settleSpend } from "./ledger.ts";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;
const ENV = ["TEAL_LLM_BUDGET_OVERRIDE", "TEAL_LLM_BUDGET_INR", "TEAL_DEFAULT_PLAN", "TEAL_USD_INR"] as const;
const saved: Record<string, string | undefined> = {};
const key = { provider: "deepseek", model: "deepseek-v4.1-flash", task: "script", tier: "instant" } as const;
const img = { provider: "replicate", model: "xai/grok-imagine-image-2", task: "thumbnail", tier: "instant" } as const;

async function clearEvents() {
  await getDb()
    .delete(schema.aiSpendEvents)
    .where(inArray(schema.aiSpendEvents.userId, [fixtures.userA.id, fixtures.userB.id]));
}

/** Holds an advisory lock in its own transaction until release() is called. */
async function holdLock(lockKey: string): Promise<{ release: () => Promise<void> }> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let locked!: () => void;
  const acquired = new Promise<void>((resolve) => (locked = resolve));
  const done = getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
    locked();
    await released;
  });
  await acquired;
  return {
    release: async () => {
      release();
      await done;
    },
  };
}

/** Resolves "done" if the promise settles within ms, else "waiting". */
async function within<T>(promise: Promise<T>, ms: number): Promise<"done" | "waiting"> {
  return Promise.race([
    promise.then(
      () => "done" as const,
      () => "done" as const,
    ),
    new Promise<"waiting">((resolve) => setTimeout(() => resolve("waiting"), ms)),
  ]);
}

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  for (const k of ENV) saved[k] = process.env[k];
});
beforeEach(async () => {
  process.env.TEAL_LLM_BUDGET_OVERRIDE = "1"; // production shape: no dev ceiling
  process.env.TEAL_DEFAULT_PLAN = "starter"; // $0.30/day, $3/month
  delete process.env.TEAL_USD_INR;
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

test("a creator's reservation waits only on that creator's lock", async () => {
  const now = new Date("2026-09-30T10:00:00Z");
  const lock = await holdLock(`ai-spend:user:${fixtures.userA.id}`);
  try {
    const forB = runMetered(fixtures.userB.id, () => reserveSpend({ ...key, estimatedUsd: 0.01, promptTokens: 1 }, now));
    assert.equal(await within(forB, 2000), "done", "creator B must not wait on creator A");
    const forA = runMetered(fixtures.userA.id, () => reserveSpend({ ...key, estimatedUsd: 0.01, promptTokens: 1 }, now));
    assert.equal(await within(forA, 300), "waiting", "creator A must wait on its own lock");
    await lock.release();
    assert.notEqual(await forA, "cap");
  } finally {
    await lock.release();
  }
});

test("without the dev ceiling, a reservation does not take the app-wide lock", async () => {
  const now = new Date("2026-09-30T10:30:00Z");
  const lock = await holdLock("ai-spend");
  const forB = runMetered(fixtures.userB.id, () => reserveSpend({ ...key, estimatedUsd: 0.01, promptTokens: 1 }, now));
  try {
    assert.equal(await within(forB, 2000), "done");
  } finally {
    await lock.release();
    await forB.catch(() => undefined);
  }
});

test("two creators at their daily limit at once each get exactly their own limit", async () => {
  const now = new Date("2026-09-30T11:00:00Z");
  const burst = (userId: string) =>
    runMetered(userId, () =>
      Promise.allSettled(Array.from({ length: 5 }, () => reserveSpend({ ...key, estimatedUsd: 0.1, promptTokens: 1 }, now))),
    );
  const [a, b] = await Promise.all([burst(fixtures.userA.id), burst(fixtures.userB.id)]);
  for (const results of [a, b]) {
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 3); // 3 × $0.10 = $0.30
    for (const r of results) {
      if (r.status === "rejected") assert.ok(r.reason instanceof UsageLimitError && r.reason.scope === "day");
    }
  }
});

test("the dev ceiling still holds across creators under a concurrent burst", async () => {
  delete process.env.TEAL_LLM_BUDGET_OVERRIDE;
  process.env.TEAL_DEFAULT_PLAN = "premium"; // pool far above the ceiling room
  process.env.TEAL_USD_INR = "100";
  const base = (await devSpendSnapshot()).spentInr;
  process.env.TEAL_LLM_BUDGET_INR = String(base + 30); // ₹30 of room = $0.30
  const now = new Date("2026-09-30T12:00:00Z");
  const one = (userId: string) => runMetered(userId, () => reserveSpend({ ...key, estimatedUsd: 0.1, promptTokens: 1 }, now));
  const results = await Promise.allSettled(
    Array.from({ length: 6 }, (_, i) => one(i % 2 ? fixtures.userA.id : fixtures.userB.id)),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 3);
  for (const r of results) {
    if (r.status === "rejected") assert.ok(r.reason instanceof LlmBudgetError && !(r.reason instanceof UsageLimitError));
  }
});

test("the image cap still holds across creators under a concurrent burst", async () => {
  process.env.TEAL_DEFAULT_PLAN = "premium";
  await resetDevSpend();
  const now = new Date();
  const results = await Promise.all(
    [fixtures.userA.id, fixtures.userB.id, fixtures.userA.id, fixtures.userB.id].map((userId) =>
      runMetered(userId, () => reserveSpend({ ...img, estimatedUsd: 0.04, promptTokens: 0, imageCap: 1 }, now)),
    ),
  );
  assert.equal(results.filter((r) => r !== "cap").length, 1);
  for (const r of results) if (r !== "cap") await settleSpend(r.id, { status: "ok", actualUsd: 0.04 });
});

test("poolMode and poolStatus agree with a plan set on the creator", async () => {
  const now = new Date("2026-09-30T13:00:00Z");
  await getDb()
    .update(schema.users)
    .set({ plan: "pro" })
    .where(inArray(schema.users.id, [fixtures.userA.id]));
  try {
    await runMetered(fixtures.userA.id, () => reserveSpend({ ...key, estimatedUsd: 0.45, promptTokens: 1 }, now));
    const status = await poolStatus(fixtures.userA.id, now);
    assert.equal(status.plan, "pro");
    assert.equal(status.dayLeftPct, 50); // 0.45 of 0.90
    assert.equal(await poolMode(fixtures.userA.id, "script", now), "normal");
    await runMetered(fixtures.userA.id, () => reserveSpend({ ...key, estimatedUsd: 0.45, promptTokens: 1 }, now));
    assert.equal(await poolMode(fixtures.userA.id, "script", now), "blocked");
    assert.equal(await poolMode(fixtures.userA.id, "doctor", now), "light");
  } finally {
    await getDb()
      .update(schema.users)
      .set({ plan: null })
      .where(inArray(schema.users.id, [fixtures.userA.id]));
  }
});

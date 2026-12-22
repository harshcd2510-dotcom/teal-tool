import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { BROLL_INCLUDED_GENS, currentPeriod } from "@/lib/constants";
import { consumeGeneration, getOrCreateUsage } from "@/lib/usage/broll-generations";
import { deleteUsageForChannel, seedTestFixtures, type TestFixtures } from "@/test/db-fixtures";

let fixtures: TestFixtures;
let cleanup: () => Promise<void>;

before(async () => {
  ({ fixtures, cleanup } = await seedTestFixtures());
  await deleteUsageForChannel(fixtures.channelA.id);
});

after(async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await cleanup();
});

test("getOrCreateUsage creates a row with included quota", async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  const usage = await getOrCreateUsage(fixtures.channelA.id);
  assert.equal(usage.channelId, fixtures.channelA.id);
  assert.equal(usage.periodYyyyMm, currentPeriod());
  assert.equal(usage.includedQuota, BROLL_INCLUDED_GENS);
  assert.equal(usage.used, 0);
});

test("consumeGeneration increments used count", async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await getOrCreateUsage(fixtures.channelA.id);
  const updated = await consumeGeneration(fixtures.channelA.id, 1);
  assert.equal(updated.used, 1);
});

test("consumeGeneration throws when quota is exhausted", async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await getOrCreateUsage(fixtures.channelA.id);
  await consumeGeneration(fixtures.channelA.id, BROLL_INCLUDED_GENS);
  await assert.rejects(
    () => consumeGeneration(fixtures.channelA.id, 1),
    /No B-roll generations left/,
  );
});

test("addExtraPack increments extraPacksPurchased on existing usage row", async () => {
  const { addExtraPack } = await import("@/lib/usage/broll-generations");
  await deleteUsageForChannel(fixtures.channelA.id);
  await getOrCreateUsage(fixtures.channelA.id);

  const updated = await addExtraPack(fixtures.channelA.id);
  assert.equal(updated.extraPacksPurchased, 1);

  const again = await addExtraPack(fixtures.channelA.id);
  assert.equal(again.extraPacksPurchased, 2);
});

test("concurrent getOrCreateUsage calls share one row instead of failing", async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  const rows = await Promise.all(Array.from({ length: 5 }, () => getOrCreateUsage(fixtures.channelA.id)));
  assert.equal(new Set(rows.map((row) => row.id)).size, 1);
});

test("concurrent consumeGeneration never spends past the quota", async () => {
  await deleteUsageForChannel(fixtures.channelA.id);
  await getOrCreateUsage(fixtures.channelA.id);
  await consumeGeneration(fixtures.channelA.id, BROLL_INCLUDED_GENS - 1);
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, () => consumeGeneration(fixtures.channelA.id, 1)),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const usage = await getOrCreateUsage(fixtures.channelA.id);
  assert.equal(usage.used, BROLL_INCLUDED_GENS);
});

import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { pacificDay, quotaGate, quotaUsedToday, recordQuota } from "@/lib/youtube/quota";

// A fixed instant far from real days, so these rows never mix with live use.
const AT = new Date("2031-03-10T20:00:00Z");
const days = [pacificDay(AT), pacificDay(new Date("2031-03-11T07:59:00Z")), pacificDay(new Date("2031-03-11T08:01:00Z"))];

async function clear() {
  await getDb().delete(schema.youtubeQuotaUsage).where(inArray(schema.youtubeQuotaUsage.day, days));
}
beforeEach(clear);
after(clear);

test("records per bucket and day", async () => {
  await recordQuota("other", 1, AT);
  await recordQuota("other", 1, AT);
  await recordQuota("search", 1, AT);
  assert.equal(await quotaUsedToday("other", AT), 2);
  assert.equal(await quotaUsedToday("search", AT), 1);
});

test("gate thresholds", async () => {
  await recordQuota("other", 7_000, AT);
  let gate = await quotaGate(AT);
  assert.equal(gate.refreshOpen, false);
  assert.equal(gate.searchOpen, true);
  assert.equal(gate.otherRemaining, 3_000);
  await recordQuota("search", 79, AT);
  assert.equal((await quotaGate(AT)).searchOpen, true);
  await recordQuota("search", 1, AT);
  gate = await quotaGate(AT);
  assert.equal(gate.searchOpen, false, "80 name searches app-wide");
});

test("pacific day rollover", async () => {
  // 2031-03-11 07:00 UTC is midnight in Los Angeles (PDT, UTC-7, starts 2031-03-09).
  assert.notEqual(pacificDay(new Date("2031-03-11T06:59:00Z")), pacificDay(new Date("2031-03-11T07:01:00Z")));
  await recordQuota("other", 1, new Date("2031-03-11T06:59:00Z"));
  await recordQuota("other", 1, new Date("2031-03-11T07:01:00Z"));
  assert.equal(await quotaUsedToday("other", new Date("2031-03-11T07:01:00Z")), 1);
});

test("an API-key call is counted before it returns", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ items: [{ id: "UCcounted0000000000000", snippet: { title: "A" } }] })) as typeof fetch;
  try {
    const { fetchChannelsByHandles } = await import("@/lib/youtube/public-data");
    const before = await quotaUsedToday("other");
    await fetchChannelsByHandles(["counted"], "test-key");
    assert.equal(await quotaUsedToday("other"), before + 1);
  } finally {
    globalThis.fetch = originalFetch;
    await getDb()
      .update(schema.youtubeQuotaUsage)
      .set({ units: sql`${schema.youtubeQuotaUsage.units} - 1` })
      .where(and(eq(schema.youtubeQuotaUsage.day, pacificDay(new Date())), eq(schema.youtubeQuotaUsage.bucket, "other")));
  }
});

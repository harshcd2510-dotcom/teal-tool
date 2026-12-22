import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { safeErrorDetail } from "@/lib/log/safe-error";
import { pacificDay } from "./pacific-day.ts";

/**
 * Google's default daily allocation (quota table, 2026-09-15): 10,000 units for every method except
 * search.list, which has its own 100-call bucket. Raise these once the quota increase is approved.
 */
export const QUOTA_DAILY_BUDGET = { other: 10_000, search: 100 } as const;
/** Past this share of `other`, refreshes of channels outside My channels pause. */
export const REFRESH_PAUSE_AT = 0.7;
/** Past this share of `search` (80 of 100 calls), name search pauses; links and @handles still work. */
export const SEARCH_PAUSE_AT = 0.8;

export type QuotaBucket = keyof typeof QUOTA_DAILY_BUDGET;

export { pacificDay };

/** Best effort: a ledger failure is logged and never fails the YouTube call it counts. */
export async function recordQuota(bucket: QuotaBucket, units = 1, at: Date = new Date()): Promise<void> {
  try {
    await getDb()
      .insert(schema.youtubeQuotaUsage)
      .values({ day: pacificDay(at), bucket, units })
      .onConflictDoUpdate({
        target: [schema.youtubeQuotaUsage.day, schema.youtubeQuotaUsage.bucket],
        set: { units: sql`${schema.youtubeQuotaUsage.units} + ${units}` },
      });
  } catch (error) {
    console.error("YouTube quota ledger write failed", safeErrorDetail(error));
  }
}

export async function quotaUsedToday(bucket: QuotaBucket, at: Date = new Date()): Promise<number> {
  const [row] = await getDb()
    .select({ units: schema.youtubeQuotaUsage.units })
    .from(schema.youtubeQuotaUsage)
    .where(and(eq(schema.youtubeQuotaUsage.day, pacificDay(at)), eq(schema.youtubeQuotaUsage.bucket, bucket)))
    .limit(1);
  return row?.units ?? 0;
}

export async function quotaGate(
  at: Date = new Date(),
): Promise<{ refreshOpen: boolean; searchOpen: boolean; otherRemaining: number }> {
  const [other, search] = await Promise.all([quotaUsedToday("other", at), quotaUsedToday("search", at)]);
  return {
    refreshOpen: other < QUOTA_DAILY_BUDGET.other * REFRESH_PAUSE_AT,
    searchOpen: search < QUOTA_DAILY_BUDGET.search * SEARCH_PAUSE_AT,
    otherRemaining: Math.max(0, QUOTA_DAILY_BUDGET.other - other),
  };
}

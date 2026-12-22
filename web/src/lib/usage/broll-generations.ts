import { eq, and, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { BROLL_EXTRA_PACK_SIZE, BROLL_INCLUDED_GENS, currentPeriod } from "@/lib/constants";
import { billingSnapshot, remainingGens, type BillingSnapshot } from "./broll-usage.ts";

export { billingSnapshot, remainingGens, type BillingSnapshot };

export async function getOrCreateUsage(channelId: string) {
  const db = getDb();
  const period = currentPeriod();
  const [row] = await db
    .select()
    .from(schema.generationUsage)
    .where(
      and(
        eq(schema.generationUsage.channelId, channelId),
        eq(schema.generationUsage.periodYyyyMm, period),
      ),
    )
    .limit(1);
  if (row) return row;
  // Two first-of-month requests (Settings + a video page) can race here; the
  // unique (channel, period) index makes the loser a no-op, then both read the one row.
  const [created] = await db
    .insert(schema.generationUsage)
    .values({
      channelId,
      periodYyyyMm: period,
      includedQuota: BROLL_INCLUDED_GENS,
      used: 0,
      extraPacksPurchased: 0,
    })
    .onConflictDoNothing({ target: [schema.generationUsage.channelId, schema.generationUsage.periodYyyyMm] })
    .returning();
  if (created) return created;
  const [existing] = await db
    .select()
    .from(schema.generationUsage)
    .where(
      and(
        eq(schema.generationUsage.channelId, channelId),
        eq(schema.generationUsage.periodYyyyMm, period),
      ),
    )
    .limit(1);
  return existing;
}

export async function consumeGeneration(channelId: string, count = 1) {
  const usage = await getOrCreateUsage(channelId);
  const db = getDb();
  const t = schema.generationUsage;
  // Check and spend in one statement so two concurrent generations can't both pass the check.
  const [updated] = await db
    .update(t)
    .set({ used: sql`${t.used} + ${count}` })
    .where(
      and(
        eq(t.id, usage.id),
        sql`${t.includedQuota} + ${t.extraPacksPurchased} * ${BROLL_EXTRA_PACK_SIZE} - ${t.used} >= ${count}`,
      ),
    )
    .returning();
  if (!updated) {
    throw new Error("No B-roll generations left this month. Buy an extra pack.");
  }
  return updated;
}

export async function addExtraPack(channelId: string) {
  const usage = await getOrCreateUsage(channelId);
  const db = getDb();
  const [updated] = await db
    .update(schema.generationUsage)
    .set({ extraPacksPurchased: sql`${schema.generationUsage.extraPacksPurchased} + 1` })
    .where(eq(schema.generationUsage.id, usage.id))
    .returning();
  return updated;
}

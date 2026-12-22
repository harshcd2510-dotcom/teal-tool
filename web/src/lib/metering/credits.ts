import "server-only";
import { and, asc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { currentPeriod } from "@/lib/constants";
import { getDb } from "@/lib/db";
import * as schema from "../db/schema.ts";
import { planForUser } from "./plan.ts";
import { clipCapCredits, PLANS, type PlanId } from "./plans.ts";

const cp = schema.creditPeriods;
const ch = schema.creditHolds;
const cg = schema.creditGrants;
const chg = schema.creditHoldGrants;
type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** This period's row, created with the plan's grant on first use (race-safe via the unique index). */
// The month's grant is fixed when its row is first created; a mid-month upgrade raises it through
// raisePlanGrant (billing), a downgrade takes effect next month.
async function periodRow(db: Db | Tx, userId: string, now: Date, lock = false) {
  const period = currentPeriod(now);
  const granted = PLANS[await planForUser(userId, db)].credits;
  await db.insert(cp).values({ userId, period, granted }).onConflictDoNothing({ target: [cp.userId, cp.period] });
  const query = db.select().from(cp).where(and(eq(cp.userId, userId), eq(cp.period, period))).limit(1);
  const [row] = lock ? await query.for("update") : await query;
  return row!;
}

/** Bought credit lots still spendable now: not revoked, not expired. Soonest expiry first. */
function liveGrants(db: Db | Tx, userId: string, now: Date) {
  return db
    .select()
    .from(cg)
    .where(and(eq(cg.userId, userId), isNull(cg.revokedAt), gt(cg.expiresAt, now)))
    .orderBy(asc(cg.expiresAt), asc(cg.createdAt));
}

const grantLeft = (g: { credits: number; used: number; held: number }) => Math.max(0, g.credits - g.used - g.held);

export async function creditBalance(userId: string, now = new Date()) {
  const db = getDb();
  const row = await periodRow(db, userId, now);
  const grants = await liveGrants(db, userId, now);
  const bought = grants.reduce((sum, g) => sum + grantLeft(g), 0);
  return {
    granted: row.granted,
    used: row.used,
    held: row.held,
    left: row.granted - row.used - row.held,
    clipLeft: clipCapCredits(row.granted) - row.clipUsed - row.clipHeld,
    /** Bought credits left (packs, 12-month lots). Spent after plan credits; not limited by the clip cap. */
    bought,
    /** Everything a hold can draw on: plan credits left plus bought credits. Use for "can I afford X". */
    spendable: Math.max(0, row.granted - row.used - row.held) + bought,
  };
}

/**
 * Reserves credits: plan credits first (clips only up to the 70% cap), then bought grants by soonest
 * expiry. The period row is locked for the transaction, so concurrent holds for a creator serialize.
 */
export async function holdCredits(
  input: { userId: string; amount: number; isClip?: boolean; reason: string },
  now = new Date(),
): Promise<{ holdId: string } | { refused: "insufficient" | "clip_cap" }> {
  const amount = Math.max(0, Math.floor(input.amount));
  const isClip = Boolean(input.isClip);
  return getDb().transaction(async (tx) => {
    const row = await periodRow(tx, input.userId, now, true);
    const planLeft = Math.max(0, row.granted - row.used - row.held);
    const clipRoom = Math.max(0, clipCapCredits(row.granted) - row.clipUsed - row.clipHeld);
    const planPart = Math.min(amount, isClip ? Math.min(planLeft, clipRoom) : planLeft);
    let rest = amount - planPart;

    const grants = rest > 0 ? await liveGrants(tx, input.userId, now).for("update") : [];
    const bought = grants.reduce((sum, g) => sum + grantLeft(g), 0);
    if (bought < rest) {
      return { refused: planLeft + bought >= amount ? ("clip_cap" as const) : ("insufficient" as const) };
    }

    await tx
      .update(cp)
      .set({
        held: sql`${cp.held} + ${planPart}`,
        ...(isClip ? { clipHeld: sql`${cp.clipHeld} + ${planPart}` } : {}),
      })
      .where(eq(cp.id, row.id));
    const [hold] = await tx
      .insert(ch)
      .values({
        userId: input.userId,
        period: row.period,
        amount,
        grantAmount: amount - planPart,
        isClip,
        reason: input.reason,
        status: "held",
      })
      .returning({ id: ch.id });
    for (const g of grants) {
      if (rest <= 0) break;
      const take = Math.min(rest, grantLeft(g));
      if (take <= 0) continue;
      await tx.update(cg).set({ held: sql`${cg.held} + ${take}` }).where(eq(cg.id, g.id));
      await tx.insert(chg).values({ holdId: hold!.id, grantId: g.id, amount: take });
      rest -= take;
    }
    return { holdId: hold!.id };
  });
}

async function settleHold(holdId: string, to: "charged" | "refunded"): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    const [hold] = await tx
      .update(ch)
      .set({ status: to, settledAt: new Date() })
      .where(and(eq(ch.id, holdId), eq(ch.status, "held")))
      .returning();
    if (!hold) return false;
    const planPart = hold.amount - hold.grantAmount;
    await tx
      .update(cp)
      .set({
        held: sql`${cp.held} - ${planPart}`,
        ...(to === "charged" ? { used: sql`${cp.used} + ${planPart}` } : {}),
        ...(hold.isClip
          ? {
              clipHeld: sql`${cp.clipHeld} - ${planPart}`,
              ...(to === "charged" ? { clipUsed: sql`${cp.clipUsed} + ${planPart}` } : {}),
            }
          : {}),
      })
      .where(and(eq(cp.userId, hold.userId), eq(cp.period, hold.period)));
    if (hold.grantAmount > 0) {
      const parts = await tx.select().from(chg).where(eq(chg.holdId, hold.id));
      for (const part of parts) {
        await tx
          .update(cg)
          .set({
            held: sql`${cg.held} - ${part.amount}`,
            ...(to === "charged" ? { used: sql`${cg.used} + ${part.amount}` } : {}),
          })
          .where(eq(cg.id, part.grantId));
      }
    }
    return true;
  });
}

export function chargeHold(holdId: string): Promise<boolean> {
  return settleHold(holdId, "charged");
}

export function refundHold(holdId: string): Promise<boolean> {
  return settleHold(holdId, "refunded");
}

/** No generation runs this long: a hold still open after it was abandoned (a Produce that never finished). */
export const STALE_HOLD_MS = 6 * 3_600_000;

/** Refunds holds left open past STALE_HOLD_MS. Returns how many were refunded. */
export async function refundStaleHolds(now = new Date()): Promise<number> {
  const stale = await getDb()
    .select({ id: ch.id })
    .from(ch)
    .where(and(eq(ch.status, "held"), lt(ch.createdAt, new Date(now.getTime() - STALE_HOLD_MS))));
  let refunded = 0;
  for (const hold of stale) if (await refundHold(hold.id)) refunded += 1;
  return refunded;
}

/** Adds a bought lot (credit pack). Idempotent per (source, sourceId); returns whether it was new. */
export async function grantCredits(
  input: { userId: string; source: string; sourceId: string; credits: number; expiresAt: Date },
  db: Db | Tx = getDb(),
): Promise<boolean> {
  const rows = await db
    .insert(cg)
    .values({
      userId: input.userId,
      source: input.source,
      sourceId: input.sourceId,
      credits: Math.max(0, Math.floor(input.credits)),
      expiresAt: input.expiresAt,
    })
    .onConflictDoNothing({ target: [cg.source, cg.sourceId] })
    .returning({ id: cg.id });
  return rows.length > 0;
}

/** Refunded pack: its unused credits stop being spendable. Spent credits stay spent. */
export async function revokeGrant(source: string, sourceId: string, now = new Date(), db: Db | Tx = getDb()) {
  await db
    .update(cg)
    .set({ revokedAt: now })
    .where(and(eq(cg.source, source), eq(cg.sourceId, sourceId), isNull(cg.revokedAt)));
}

/** Mid-month upgrade: this month's plan credits rise to the new plan's grant (never lowered). */
export async function raisePlanGrant(userId: string, plan: PlanId, now = new Date(), db: Db | Tx = getDb()) {
  const granted = PLANS[plan].credits;
  const period = currentPeriod(now);
  await db.insert(cp).values({ userId, period, granted }).onConflictDoNothing({ target: [cp.userId, cp.period] });
  await db
    .update(cp)
    .set({ granted: sql`greatest(${cp.granted}, ${granted})` })
    .where(and(eq(cp.userId, userId), eq(cp.period, period)));
}

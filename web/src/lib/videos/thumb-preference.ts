import "server-only";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { planForUser } from "@/lib/metering/plan";
import type { PlanId } from "@/lib/metering/plans";
import { shouldAskBestThumb } from "@/lib/renderers/thumb-defaults";

export type ThumbPreference = { plan: PlanId; alwaysBest: boolean | null; ask: boolean };

/** The creator's "always include a best thumbnail" setting, and whether to ask for it. */
export async function thumbPreference(userId: string): Promise<ThumbPreference> {
  const db = getDb();
  const [row] = await db
    .select({ alwaysBest: schema.users.alwaysBestThumb })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  const plan = await planForUser(userId, db);
  const alwaysBest = row?.alwaysBest ?? null;
  return { plan, alwaysBest, ask: shouldAskBestThumb(plan, alwaysBest) };
}

export async function setAlwaysBestThumb(userId: string, value: boolean): Promise<void> {
  await getDb().update(schema.users).set({ alwaysBestThumb: value }).where(eq(schema.users.id, userId));
}

import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "../db/schema.ts";
import { isPlanId, type PlanId } from "./plans.ts";
import { localMode } from "../local-mode.ts";

type Selectable = Pick<ReturnType<typeof getDb>, "select">;

/**
 * Usage limits for everyone without a stored plan. Teal Tool runs on your own AI keys, so the
 * default is the largest pool ("premium"); set TEAL_DEFAULT_PLAN=starter or pro to cap your own spend.
 */
export function defaultPlan(): PlanId {
  const raw = process.env.TEAL_DEFAULT_PLAN?.trim();
  return isPlanId(raw) ? raw : "premium";
}

/** AI features off for everyone: only with TEAL_DEFAULT_PLAN=none on a shared (Google sign-in) install. */
export function paywallOn(): boolean {
  if (localMode()) return false;
  return process.env.TEAL_DEFAULT_PLAN?.trim() === "none";
}

/** The plan that sizes pools, credits and routing: the stored plan, then the default. */
export function effectivePlan(row: { plan: string | null; email: string | null }): PlanId {
  return isPlanId(row.plan) ? row.plan : defaultPlan();
}

async function userRow(userId: string, db: Selectable) {
  const [row] = await db
    .select({ plan: schema.users.plan, email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  return row;
}

/** The plan the creator has paid for (or is comped/defaulted to), or null behind the paywall. */
export async function planAccessForUser(userId: string, db: Selectable = getDb()): Promise<PlanId | null> {
  const row = await userRow(userId, db);
  if (isPlanId(row?.plan)) return row.plan;
  return paywallOn() ? null : defaultPlan();
}

/** Plan used to size pools and credits; never null (the paywall is enforced at the entry points). */
export async function planForUser(userId: string, db: Selectable = getDb()): Promise<PlanId> {
  return effectivePlan((await userRow(userId, db)) ?? { plan: null, email: null });
}

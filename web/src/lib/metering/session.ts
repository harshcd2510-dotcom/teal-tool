import "server-only";
import { auth } from "@/auth";
import { runMetered } from "./context.ts";
import { NO_PLAN_MESSAGE, NoPlanError } from "./errors.ts";
import { paywallOn, planAccessForUser } from "./plan.ts";

/**
 * Runs a server action or route for the signed-in creator, so its model calls are metered. Signed out:
 * unmetered. Signed in without a plan while the paywall is on: the caller's `onNoPlan` result (its own
 * "Choose a plan" state, redirect or 402), else NoPlanError (a UsageLimitError).
 */
export async function meteredAction<T>(
  fn: () => Promise<T>,
  onNoPlan?: (message: string) => T | Promise<T>,
): Promise<T> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return fn();
  // Paywall off (dev, private beta): everyone has a plan, no lookup needed.
  if (paywallOn() && process.env.DATABASE_URL && !(await planAccessForUser(userId))) {
    if (onNoPlan) return onNoPlan(NO_PLAN_MESSAGE);
    throw new NoPlanError();
  }
  return runMetered(userId, fn);
}

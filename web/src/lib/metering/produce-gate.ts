import "server-only";
import { NO_PLAN_MESSAGE, UsageLimitError } from "./errors.ts";
import { poolStatus } from "./ledger.ts";
import { paywallOn, planAccessForUser } from "./plan.ts";

/** Heavy jobs (Produce, Rescue, tool runs) wait when the pool is used up; chat has light mode instead. */
export async function produceBlockedMessage(userId: string, now = new Date()): Promise<string | null> {
  if (paywallOn() && !(await planAccessForUser(userId))) return NO_PLAN_MESSAGE;
  const status = await poolStatus(userId, now);
  if (status.monthExhausted) return new UsageLimitError("month", status.monthResetsAt).message;
  if (status.dayExhausted) return new UsageLimitError("day", status.dayResetsAt).message;
  return null;
}

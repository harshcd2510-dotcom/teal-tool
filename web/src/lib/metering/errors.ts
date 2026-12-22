import { LlmBudgetError } from "../llm/types.ts";

const MONTH = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export class UsageLimitError extends LlmBudgetError {
  readonly scope: "day" | "month" | "light";
  readonly resetsAt: Date;

  constructor(scope: "day" | "month" | "light", resetsAt: Date) {
    super(
      scope === "month"
        ? `You've used this month's usage. It resets on ${MONTH.format(resetsAt)}.`
        : "You've used today's usage. It resets at midnight UTC.",
      0,
      0,
    );
    this.name = "UsageLimitError";
    this.scope = scope;
    this.resetsAt = resetsAt;
  }
}

export const NO_PLAN_MESSAGE = "AI features are turned off on this install (TEAL_DEFAULT_PLAN=none).";
export const BILLING_URL = "/settings?tab=usage";

/** Signed-in creator without a plan while the paywall is on (see `planAccessForUser`). */
export class NoPlanError extends UsageLimitError {
  constructor() {
    super("month", new Date(0));
    this.message = NO_PLAN_MESSAGE;
    this.name = "NoPlanError";
  }
}

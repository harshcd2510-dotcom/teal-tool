import { inngest } from "@/inngest/client";
import { refundStaleHolds } from "@/lib/metering/credits";

/** Hourly: refund premium-credit holds left open by a job that never finished (e.g. an abandoned Best Produce). */
export const creditHoldSweep = inngest.createFunction(
  { id: "credit-hold-sweep", triggers: [{ cron: "45 * * * *" }] },
  async ({ step }) => {
    const refunded = await step.run("refund-stale-holds", () => refundStaleHolds());
    return { refunded };
  },
);

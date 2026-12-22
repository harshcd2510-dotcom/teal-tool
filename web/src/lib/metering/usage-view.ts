import "server-only";
import { creditBalance } from "./credits.ts";
import { poolStatus, sectionSpendMicros } from "./ledger.ts";
import { PLANS, USAGE_SECTIONS, type PlanId, type UsageSection } from "./plans.ts";

export type UsageView = {
  plan: PlanId;
  dayLeftPct: number;
  monthLeftPct: number;
  credits: { left: number; granted: number; bought: number };
  sections: { id: UsageSection; label: string; pctOfMonth: number }[];
};

export async function usageView(userId: string, now = new Date()): Promise<UsageView> {
  const [status, spend, credits] = await Promise.all([
    poolStatus(userId, now),
    sectionSpendMicros(userId, now),
    creditBalance(userId, now),
  ]);
  const monthly = PLANS[status.plan].monthlyMicros;
  const sections = USAGE_SECTIONS.filter((s) => spend[s.id] > 0)
    .map((s) => ({ id: s.id, label: s.label, pctOfMonth: Math.max(1, Math.round((spend[s.id] / monthly) * 100)) }))
    .sort((a, b) => b.pctOfMonth - a.pctOfMonth);
  return {
    plan: status.plan,
    dayLeftPct: status.dayLeftPct,
    monthLeftPct: status.monthLeftPct,
    credits: { left: credits.left, granted: credits.granted, bought: credits.bought },
    sections,
  };
}

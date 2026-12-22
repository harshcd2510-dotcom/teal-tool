import type { LlmTask } from "../llm/types.ts";

export const PLAN_IDS = ["starter", "pro", "premium"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === "string" && (PLAN_IDS as readonly string[]).includes(value);
}

const MICROS = 1_000_000;

/** ADR 2026-09-30: usage pool per month, daily limit = monthly / 10, premium credits per month. */
export const PLANS: Record<PlanId, { monthlyMicros: number; dailyMicros: number; credits: number }> = {
  starter: { monthlyMicros: 3_000_000, dailyMicros: 300_000, credits: 50 },
  pro: { monthlyMicros: 9_000_000, dailyMicros: 900_000, credits: 300 },
  premium: { monthlyMicros: 18_000_000, dailyMicros: 1_800_000, credits: 1000 },
};

export const CREDIT_USD = 0.02;
export const CLIP_CAP_SHARE = 0.7;
/** Integer form of CLIP_CAP_SHARE, so JS and SQL round the same way. */
export const CLIP_CAP_PERCENT = 70;

export function clipCapCredits(granted: number): number {
  return Math.floor((granted * CLIP_CAP_PERCENT) / 100);
}
/** Light mode (pool used up): cheapest models only, at most $0.10 per creator per day. */
export const LIGHT_DAILY_MICROS = 100_000;
/** Chat-like tasks that keep working in light mode. */
export const LIGHT_TASKS: readonly LlmTask[] = ["doctor", "identity_guide", "ask_classify"];

export function usdToMicros(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  // Round away float noise (0.000123 * 1e6 = 123.00000000000001) before rounding up.
  return Math.ceil(Math.round(usd * MICROS * 1e6) / 1e6);
}

export function dayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function nextUtcMidnight(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

export function nextPeriodStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

export type UsageSection = "chat" | "research" | "scripts" | "packaging" | "thumbnails" | "broll";

export const USAGE_SECTIONS: { id: UsageSection; label: string }[] = [
  { id: "chat", label: "Chat" },
  { id: "research", label: "Research" },
  { id: "scripts", label: "Scripts" },
  { id: "packaging", label: "Titles & Kit" },
  { id: "thumbnails", label: "Thumbnails" },
  { id: "broll", label: "B-roll" },
];

const TASK_SECTION: Record<LlmTask, UsageSection> = {
  doctor: "chat",
  identity_guide: "chat",
  ask_classify: "chat",
  ask_rewrite: "chat",
  ask_pack: "chat",
  insight_copy: "chat",
  research: "research",
  script: "scripts",
  chapters: "scripts",
  package: "packaging",
  kit: "packaging",
  thumbnail: "thumbnails",
  broll: "broll",
  motion_prompt: "broll",
  voice_profile: "scripts",
};

export function sectionForTask(task: LlmTask): UsageSection {
  return TASK_SECTION[task];
}

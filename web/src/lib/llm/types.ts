export const LLM_TASKS = [
  "package",
  "script",
  "broll",
  "thumbnail",
  "ask_classify",
  "ask_rewrite",
  "ask_pack",
  "kit",
  "chapters",
  "research",
  "doctor",
  "identity_guide",
  "insight_copy",
  "motion_prompt",
  "voice_profile",
] as const;

export type LlmTask = (typeof LLM_TASKS)[number];

/** Internal Auto-LLM vs template layers. Not a creator Instant/Quality picker. */
export const LLM_TIERS = ["instant", "quality"] as const;
export type LlmTier = (typeof LLM_TIERS)[number];

export const LLM_PROVIDERS = ["deepseek", "openai", "gemini"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

/**
 * Job classes for the task-aware router. Recommended *classes* (research §8.3)
 * are candidates to eval — not eternal winners and not brand.
 */
export const LLM_JOB_CLASSES = [
  "cheap_extract",
  "research",
  "packaging",
  "script",
  "polish",
  "doctor_copy",
  "motion_prompt",
] as const;

export type LlmJobClass = (typeof LLM_JOB_CLASSES)[number];

export const LLM_TASK_JOB_CLASS: Record<LlmTask, LlmJobClass> = {
  ask_classify: "cheap_extract",
  kit: "cheap_extract",
  chapters: "cheap_extract",
  research: "research",
  package: "packaging",
  thumbnail: "packaging",
  script: "script",
  ask_rewrite: "polish",
  ask_pack: "polish",
  doctor: "doctor_copy",
  identity_guide: "doctor_copy",
  insight_copy: "doctor_copy",
  broll: "motion_prompt",
  motion_prompt: "motion_prompt",
  voice_profile: "research",
};

/** Auto-router providers plus the extra vendors the developer Model Lab can call. */
export type LlmVendor = LlmProvider | "zai" | "anthropic" | "hemmingway" | "openrouter";

/** Image render spend is recorded on the same ledger, not as a copy-routing provider. */
export type SpendProvider = LlmVendor | "replicate";

export function isLlmTask(value: unknown): value is LlmTask {
  return typeof value === "string" && (LLM_TASKS as readonly string[]).includes(value);
}

export function isLlmTier(value: unknown): value is LlmTier {
  return value === "instant" || value === "quality";
}

export function parseLlmTier(value: unknown): LlmTier {
  return value === "quality" ? "quality" : "instant";
}

export class LlmBudgetError extends Error {
  readonly remainingInr: number;
  readonly estimatedInr: number;

  constructor(message: string, remainingInr: number, estimatedInr: number) {
    super(message);
    this.name = "LlmBudgetError";
    this.remainingInr = remainingInr;
    this.estimatedInr = estimatedInr;
  }
}

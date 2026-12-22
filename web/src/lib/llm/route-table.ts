/**
 * Per-plan Auto routes and the Best route.
 *
 * Pure data: catalog ids from `models.ts`. Jev (or the heuristic) labels free-form chat; code picks
 * the route from the plan, the label and how much of the usage pool is left. Creators never see
 * any of this. Each list is tried in order; models without a key are skipped, and the existing
 * Auto chain (DeepSeek V4.1 Flash first) always follows as the last fallback.
 */
import type { PlanId } from "../metering/plans.ts";
import type { LlmTask } from "./types.ts";

export const ROUTE_CLASSES = ["chat", "reasoning", "script", "creative", "strategy", "quick"] as const;
export type RouteClass = (typeof ROUTE_CLASSES)[number];

export const ROUTE_STAKES = ["low", "medium", "high"] as const;
export type RouteStakes = (typeof ROUTE_STAKES)[number];

/** What Jev labels a chat request as. */
export const JEV_TASK_LABELS = ["script", "creative", "strategy", "chat", "quick"] as const;
export type JevTaskLabel = (typeof JEV_TASK_LABELS)[number];

/** normal: ≥ 25% of today and this month left; low: < 25%; critical: < 10%. Light mode is Plan 1's. */
export const POOL_BANDS = ["normal", "low", "critical"] as const;
export type PoolBand = (typeof POOL_BANDS)[number];

export const LOW_POOL_PCT = 25;
export const CRITICAL_POOL_PCT = 10;

export function poolBand(dayLeftPct: number, monthLeftPct: number): PoolBand {
  const left = Math.min(dayLeftPct, monthLeftPct);
  if (left < CRITICAL_POOL_PCT) return "critical";
  if (left < LOW_POOL_PCT) return "low";
  return "normal";
}

/** Fixed engine tasks know their class; chat tasks are classified per request. */
const TASK_CLASS: Record<LlmTask, RouteClass> = {
  doctor: "chat",
  identity_guide: "chat",
  research: "reasoning",
  script: "script",
  ask_pack: "script",
  package: "creative",
  thumbnail: "creative",
  ask_rewrite: "creative",
  ask_classify: "quick",
  kit: "quick",
  chapters: "quick",
  broll: "quick",
  motion_prompt: "quick",
  insight_copy: "quick",
  voice_profile: "reasoning",
};

export function taskRouteClass(task: LlmTask): RouteClass {
  return TASK_CLASS[task];
}

/** Free-form chat requests Jev (or the heuristic) labels before routing. */
export const CLASSIFIED_TASKS: readonly LlmTask[] = ["doctor", "identity_guide"];

export function routeClassForLabels(labels: { task: JevTaskLabel; needsWeb: boolean }): RouteClass {
  // "chat (reasoning, research, tools)" in the ADR table.
  if (labels.needsWeb && (labels.task === "chat" || labels.task === "quick")) return "reasoning";
  return labels.task;
}

type ByStakes = Record<RouteStakes, readonly string[]>;
const same = (ids: readonly string[]): ByStakes => ({ low: ids, medium: ids, high: ids });

const DEEPSEEK = "deepseek-v4.1-flash";
const GLM_FLASH = "glm-5.3-flash";
const GLM = "glm-5.3";
const GEMINI = "gemini-3.8-flash";
const LUNA = "gpt-6-luna";
const SONNET = "sonnet-5.5";
const OPUS = "opus-5.5";
const SOL = "gpt-6.1-sol";

// ADR fallbacks: DeepSeek ↔ GLM 5.3 Flash, Gemini 3.8 Flash → GPT-6 Luna, Sonnet 5.5 → GLM 5.3.
const CHAT = same([GLM_FLASH, DEEPSEEK]);
const FLASH_REASONING = same([GEMINI, LUNA]);

const NORMAL: Record<PlanId, Record<RouteClass, ByStakes>> = {
  starter: {
    chat: CHAT,
    reasoning: FLASH_REASONING,
    quick: FLASH_REASONING,
    script: { low: [GLM, GEMINI], medium: [GLM, GEMINI], high: [SONNET, GLM] },
    creative: { low: [GLM], medium: [GLM], high: [SONNET, GLM] },
    strategy: FLASH_REASONING,
  },
  pro: {
    chat: CHAT,
    reasoning: FLASH_REASONING,
    quick: FLASH_REASONING,
    script: { low: [SONNET, GLM], medium: [SONNET, GLM], high: [OPUS, SONNET, GLM] },
    creative: same([SONNET, GLM]),
    strategy: { low: [SONNET, SOL], medium: [SONNET, SOL], high: [OPUS, SONNET, SOL] },
  },
  premium: {
    chat: CHAT,
    reasoning: FLASH_REASONING,
    quick: FLASH_REASONING,
    script: { low: [SONNET, GLM], medium: [OPUS, SONNET, GLM], high: [OPUS, SONNET, GLM] },
    creative: { low: [SONNET, GLM], medium: [SONNET, GLM], high: [OPUS, SONNET, GLM] },
    strategy: { low: [SONNET, GLM], medium: [OPUS, SONNET, GLM], high: [OPUS, SONNET, GLM] },
  },
};

/** Under 25% left: the pool shifts to cheaper models, same on every plan. */
const LOW: Record<RouteClass, readonly string[]> = {
  chat: [GLM_FLASH, DEEPSEEK],
  reasoning: [GEMINI, LUNA],
  strategy: [GEMINI, LUNA],
  script: [GLM, DEEPSEEK],
  creative: [GLM, DEEPSEEK],
  quick: [DEEPSEEK, GLM_FLASH],
};

/** Under 10% left: the cheapest workhorse for everything. */
const CRITICAL: Record<RouteClass, readonly string[]> = {
  chat: [GLM_FLASH, DEEPSEEK],
  reasoning: [DEEPSEEK, GLM_FLASH],
  strategy: [DEEPSEEK, GLM_FLASH],
  script: [DEEPSEEK, GLM_FLASH],
  creative: [DEEPSEEK, GLM_FLASH],
  quick: [DEEPSEEK, GLM_FLASH],
};

export function planRouteModels(input: {
  plan: PlanId;
  cls: RouteClass;
  stakes: RouteStakes;
  band: PoolBand;
  /** Hemmingway-1 for friendly chat once it is wired for Auto (TEAL_ROUTE_HEMMINGWAY=1). */
  hemmingway?: boolean;
}): string[] {
  const ids =
    input.band === "critical"
      ? CRITICAL[input.cls]
      : input.band === "low"
        ? LOW[input.cls]
        : NORMAL[input.plan][input.cls][input.stakes];
  const out = [...ids];
  if (input.hemmingway && input.cls === "chat") out.unshift("hemmingway-1");
  return [...new Set(out)];
}

/** Every model a plan route can name (for "is any model reachable"). */
export const PLAN_ROUTE_MODEL_IDS: readonly string[] = [
  ...new Set([
    ...Object.values(NORMAL).flatMap((byClass) => Object.values(byClass).flatMap((byStakes) => Object.values(byStakes).flat())),
    ...Object.values(LOW).flat(),
    ...Object.values(CRITICAL).flat(),
  ]),
];

/** Best mode: the top models only. Sonnet is a normal Pro/Premium route, so it is not "Best". */
export const BEST_MODEL_IDS: readonly string[] = [OPUS, SOL];

const BEST: Record<RouteClass, readonly string[]> = {
  chat: [OPUS, SOL],
  reasoning: [SOL, OPUS],
  strategy: [OPUS, SOL],
  script: [OPUS, SOL],
  creative: [OPUS, SOL],
  quick: [SOL, OPUS],
};

export function bestRouteModels(cls: RouteClass): string[] {
  return [...BEST[cls]];
}

/** Tasks that use the Best chain inside a Best scope (the "main pieces"). Others stay on Auto. */
export const BEST_TASKS: readonly LlmTask[] = [
  "doctor",
  "identity_guide",
  "research",
  "script",
  "package",
  "thumbnail",
  "ask_rewrite",
  "ask_pack",
];

/**
 * Premium credits per Best run, priced at our cost: a small action, one
 * main piece and a whole Produce; Tools add Metadata (titles + description) and a Research report (two long
 * reasoning calls); a whole Produce whose script also gets the creator-voice pass costs `produceVoice`
 *.
 */
export const BEST_PRICES = { small: 2, metadata: 3, main: 5, research: 10, produce: 15, produceVoice: 20 } as const;
export type BestSize = keyof typeof BEST_PRICES;

/** What a Best toggle shows: the price first, and whether it can be used now. */
export type BestOffer = { price: number; state: "ready" | "no_credits" | "unavailable" };

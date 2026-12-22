import "server-only";

import { catalogKey } from "./catalog-route.ts";
import { labModelById, type LabReasoning } from "./models.ts";
import { PLAN_ROUTE_MODEL_IDS } from "./route-table.ts";
import { LLM_TASK_JOB_CLASS, type LlmJobClass, type LlmProvider, type LlmTask, type LlmTier, type LlmVendor } from "./types.ts";

export type LlmRoute = {
  provider: LlmProvider;
  model: string;
  baseUrl: string;
  apiKeyEnv: string;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  timeoutMs: number;
  maxOutputTokens: number;
  expectedOutputTokens: number;
  thinking: "disabled" | "enabled" | "default";
  /** Model Lab only: vendor-specific request shape. Auto routes leave these unset. */
  labId?: string;
  reasoning?: LabReasoning;
  omitTemperature?: boolean;
  maxTokensField?: "max_tokens" | "max_completion_tokens";
};

/** Official DeepSeek API id for V4.1 Flash. Retired alias `deepseek-v4-flash` still routes here. */
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-flash";
export const DEFAULT_DEEPSEEK_THINKING: LlmRoute["thinking"] = "enabled";

export type RouteRole = "primary" | "cheaper";

export type ResolvedLlmRoute = LlmRoute & { apiKey: string };

/** Any callable route: an Auto route, or a Model Lab pick on another vendor. */
export type AnyLlmRoute = Omit<LlmRoute, "provider"> & { provider: LlmVendor; apiKey: string };

/** "plan": a per-plan Auto route; "best": a Best-mode route paid by credits. */
export type RoutedLlmAttempt = AnyLlmRoute & { role: RouteRole | "lab" | "plan" | "best"; routeNote?: string };

type AutoRoutedAttempt = ResolvedLlmRoute & { role: RouteRole };

export type PeekedLlmRoute = Pick<LlmRoute, "provider" | "model" | "baseUrl">;

export type TaskRouteSpec = {
  jobClass: LlmJobClass;
  primary: LlmRoute;
};

/**
 * Development defaults. Router winners in production come from our
 * YouTube-task evals — swap via env / this table, not a UI model picker.
 * Creators never choose Instant vs Quality. Do not tattoo a vendor here.
 *
 * Prices are conservative cache-miss / peak-ish USD per 1M tokens so the ₹400
 * cap does not silently overrun after DeepSeek peak billing.
 */
const DEEPSEEK_FLASH: LlmRoute = {
  provider: "deepseek",
  model: DEFAULT_DEEPSEEK_MODEL,
  baseUrl: "https://api.deepseek.com",
  apiKeyEnv: "DEEPSEEK_API_KEY",
  inputUsdPerMillion: 0.44,
  outputUsdPerMillion: 1.32,
  timeoutMs: 90_000,
  maxOutputTokens: 4000,
  expectedOutputTokens: 2500,
  thinking: DEFAULT_DEEPSEEK_THINKING,
};

const DEEPSEEK_FLASH_SHORT: LlmRoute = {
  ...DEEPSEEK_FLASH,
  timeoutMs: 60_000,
  maxOutputTokens: 2000,
  expectedOutputTokens: 800,
};

/**
 * Long Produce pieces (research, script, packaging): thinking spends output tokens before the JSON,
 * so a 4000 cap cut long scripts off and Produce fell back to templates. Same room as catalog routes.
 */
const DEEPSEEK_FLASH_LONG: LlmRoute = {
  ...DEEPSEEK_FLASH,
  // Web search (≤ 45 s) + this call stay inside the 3-minute stale-stage window.
  timeoutMs: 110_000,
  maxOutputTokens: 12_000,
};

/** Conversational jobs (Channel Doctor, Avatar Teal): thinking eats tokens before the reply. */
const DEEPSEEK_FLASH_CHAT: LlmRoute = {
  ...DEEPSEEK_FLASH,
  timeoutMs: 90_000,
  maxOutputTokens: 8000,
  expectedOutputTokens: 1800,
};

const OPENAI_COMPAT: LlmRoute = {
  provider: "openai",
  model: "gpt-4.1-mini",
  baseUrl: "https://api.openai.com/v1",
  apiKeyEnv: "OPENAI_API_KEY",
  inputUsdPerMillion: 0.4,
  outputUsdPerMillion: 1.6,
  timeoutMs: 45_000,
  maxOutputTokens: 2500,
  expectedOutputTokens: 1200,
  thinking: "default",
};

const GEMINI_COMPAT: LlmRoute = {
  provider: "gemini",
  model: "gemini-2.5-flash",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  apiKeyEnv: "GEMINI_API_KEY",
  inputUsdPerMillion: 0.3,
  outputUsdPerMillion: 2.5,
  timeoutMs: 45_000,
  maxOutputTokens: 2500,
  expectedOutputTokens: 1200,
  thinking: "default",
};

const PROVIDER_PRESETS: Record<LlmProvider, LlmRoute> = {
  deepseek: DEEPSEEK_FLASH,
  openai: OPENAI_COMPAT,
  gemini: GEMINI_COMPAT,
};

const WINNER_CLAIM_MODELS = ["sonnet", "opus", "fable", "gemini"] as const;

function isDefaultDeepSeekModel(model: string): boolean {
  return model === DEFAULT_DEEPSEEK_MODEL || model === "deepseek-v4-flash";
}

function flashForJob(jobClass: LlmJobClass): LlmRoute {
  if (jobClass === "doctor_copy") return DEEPSEEK_FLASH_CHAT;
  if (jobClass === "cheap_extract" || jobClass === "motion_prompt") {
    return DEEPSEEK_FLASH_SHORT;
  }
  if (jobClass === "research" || jobClass === "script" || jobClass === "packaging") return DEEPSEEK_FLASH_LONG;
  return DEEPSEEK_FLASH;
}

function specFor(task: LlmTask): TaskRouteSpec {
  const jobClass = LLM_TASK_JOB_CLASS[task];
  // The Kit description is written prose now, not an extract: the short cap left no room after thinking.
  // B-roll reads the whole written script now; on the short cap thinking used every token (empty answer).
  return { jobClass, primary: task === "kit" || task === "broll" ? DEEPSEEK_FLASH : flashForJob(jobClass) };
}

export const LLM_TASK_ROUTES: Record<LlmTask, TaskRouteSpec> = {
  package: specFor("package"),
  script: specFor("script"),
  broll: specFor("broll"),
  thumbnail: specFor("thumbnail"),
  ask_classify: specFor("ask_classify"),
  ask_rewrite: specFor("ask_rewrite"),
  ask_pack: specFor("ask_pack"),
  kit: specFor("kit"),
  chapters: specFor("chapters"),
  research: specFor("research"),
  doctor: specFor("doctor"),
  identity_guide: specFor("identity_guide"),
  insight_copy: specFor("insight_copy"),
  motion_prompt: specFor("motion_prompt"),
  voice_profile: specFor("voice_profile"),
};

export function defaultRouteClaimsNoWinner(route: LlmRoute): boolean {
  const model = route.model.toLowerCase();
  if (route.provider === "deepseek" && isDefaultDeepSeekModel(model)) {
    return true;
  }
  return !WINNER_CLAIM_MODELS.some((token) => model.includes(token));
}

export function taskEnvName(task: LlmTask, suffix: "PROVIDER" | "MODEL" | "BASE_URL" | "INPUT_USD_PER_MILLION" | "OUTPUT_USD_PER_MILLION"): string {
  return `TEAL_LLM_TASK_${task.toUpperCase()}_${suffix}`;
}

function trimEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}

function keyFor(route: LlmRoute): string | undefined {
  return trimEnv(route.apiKeyEnv);
}

function parseProvider(value: string | undefined): LlmProvider | undefined {
  if (value === "deepseek" || value === "openai" || value === "gemini") return value;
  return undefined;
}

function withTaskShape(preset: LlmRoute, template: LlmRoute): LlmRoute {
  return {
    ...preset,
    maxOutputTokens: template.maxOutputTokens,
    expectedOutputTokens: template.expectedOutputTokens,
    timeoutMs: template.timeoutMs,
    thinking: preset.provider === "deepseek" ? template.thinking : preset.thinking,
  };
}

function presetFor(provider: LlmProvider, template: LlmRoute): LlmRoute {
  const route = withTaskShape(PROVIDER_PRESETS[provider], template);
  if (provider === "openai") {
    route.baseUrl = trimEnv("OPENAI_BASE_URL") ?? route.baseUrl;
    route.model = trimEnv("ENGINE_MODEL") ?? route.model;
  }
  return route;
}

function applyEnvOverrides(task: LlmTask, route: LlmRoute, tier: LlmTier): LlmRoute {
  const provider =
    parseProvider(trimEnv(taskEnvName(task, "PROVIDER"))) ??
    parseProvider(tier === "quality" ? trimEnv("TEAL_LLM_QUALITY_PROVIDER") : trimEnv("TEAL_LLM_INSTANT_PROVIDER")) ??
    parseProvider(trimEnv("TEAL_LLM_PROVIDER"));
  let next = { ...route };
  if (provider) {
    next = { ...presetFor(provider, route) };
  }
  const modelScope = [
    `TEAL_LLM_TASK_${task.toUpperCase()}`,
    `TEAL_LLM_${tier.toUpperCase()}`,
    "TEAL_LLM",
  ].find((prefix) => trimEnv(`${prefix}_MODEL`));
  const model = modelScope ? trimEnv(`${modelScope}_MODEL`) : undefined;
  const baseUrl =
    trimEnv(taskEnvName(task, "BASE_URL")) ??
    (tier === "quality" ? trimEnv("TEAL_LLM_QUALITY_BASE_URL") : trimEnv("TEAL_LLM_INSTANT_BASE_URL")) ??
    trimEnv("TEAL_LLM_BASE_URL");
  if (model) next.model = model;
  if (baseUrl) next.baseUrl = baseUrl.replace(/\/$/, "");
  return withPrices(next, modelScope);
}

function withPrices(route: LlmRoute, modelScope?: string): LlmRoute {
  const customModel =
    route.provider === "deepseek"
      ? !isDefaultDeepSeekModel(route.model)
      : route.model !== PROVIDER_PRESETS[route.provider].model;
  // Default fallback models keep their own prices. Legacy ENGINE_MODEL uses
  // provider-specific rates; model overrides use rates from that exact scope.
  if (!customModel && !modelScope) return route;
  const scope = modelScope ?? route.provider.toUpperCase();
  function price(suffix: "INPUT_USD_PER_MILLION" | "OUTPUT_USD_PER_MILLION", defaultPrice: number) {
    const raw = trimEnv(`${scope}_${suffix}`);
    if (raw === undefined) return customModel ? Number.NaN : defaultPrice;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : Number.NaN;
  }
  return {
    ...route,
    inputUsdPerMillion: price("INPUT_USD_PER_MILLION", route.inputUsdPerMillion),
    outputUsdPerMillion: price("OUTPUT_USD_PER_MILLION", route.outputUsdPerMillion),
  };
}

function usesDeepSeekAlias(): boolean {
  const base = trimEnv("OPENAI_BASE_URL");
  if (!base) return false;
  try {
    const host = new URL(base).hostname;
    return host === "deepseek.com" || host.endsWith(".deepseek.com");
  } catch {
    return false;
  }
}

function resolveWithKey(route: LlmRoute, role: RouteRole): AutoRoutedAttempt | null {
  // Unknown models require explicit rates before any paid call can be made.
  if (!Number.isFinite(route.inputUsdPerMillion) || !Number.isFinite(route.outputUsdPerMillion)) return null;
  // This credential belongs to DeepSeek, not a second native OpenAI candidate.
  if (route.provider === "openai" && usesDeepSeekAlias()) return null;
  const namedKey = keyFor(route);
  if (namedKey) {
    return { ...route, apiKey: namedKey, baseUrl: route.baseUrl.replace(/\/$/, ""), role };
  }
  if (route.provider === "deepseek") {
    const openaiKey = trimEnv("OPENAI_API_KEY");
    const openaiBase = trimEnv("OPENAI_BASE_URL");
    if (openaiKey && openaiBase && usesDeepSeekAlias()) {
      return {
        ...route,
        apiKey: openaiKey,
        baseUrl: openaiBase.replace(/\/$/, ""),
        role,
      };
    }
  }
  return null;
}

function expectedUsd(route: LlmRoute): number {
  return (800 / 1_000_000) * route.inputUsdPerMillion + (route.expectedOutputTokens / 1_000_000) * route.outputUsdPerMillion;
}

function cheaperSpecs(primary: LlmRoute, template: LlmRoute): LlmRoute[] {
  return (Object.keys(PROVIDER_PRESETS) as LlmProvider[])
    .filter((provider) => provider !== primary.provider)
    .map((provider) => withPrices(presetFor(provider, template)))
    .sort((a, b) => expectedUsd(a) - expectedUsd(b) || a.provider.localeCompare(b.provider));
}

function sameEndpoint(a: Pick<LlmRoute, "provider" | "model" | "baseUrl">, b: Pick<LlmRoute, "provider" | "model" | "baseUrl">): boolean {
  return a.provider === b.provider && a.model === b.model && a.baseUrl === b.baseUrl;
}

export function resolveRouteChain(task: LlmTask, tier: LlmTier): AutoRoutedAttempt[] {
  const template = LLM_TASK_ROUTES[task].primary;
  const primarySpec = applyEnvOverrides(task, template, tier);
  const chain: AutoRoutedAttempt[] = [];
  const primary = resolveWithKey(primarySpec, "primary");
  if (primary) chain.push(primary);
  for (const spec of cheaperSpecs(primarySpec, template)) {
    const resolved = resolveWithKey(spec, "cheaper");
    if (!resolved) continue;
    if (chain.some((item) => sameEndpoint(item, resolved))) continue;
    chain.push(resolved);
  }
  return chain;
}

/**
 * Some model can answer: the plain Auto chain, or (with plan routing on) any model in the plan tables,
 * which may be reachable through Anthropic, Z.ai or OpenRouter keys alone.
 */
export function llmConfigured(): boolean {
  if (resolveRoute("package", "instant") != null) return true;
  return process.env.TEAL_PLAN_ROUTING?.trim() !== "0" && PLAN_ROUTE_MODEL_IDS.some((id) => {
    const model = labModelById(id);
    return model ? catalogKey(model) != null : false;
  });
}

export function providerKeyConfigured(provider: LlmProvider): boolean {
  return Boolean(trimEnv(PROVIDER_PRESETS[provider].apiKeyEnv));
}

export function peekRoute(task: LlmTask, tier: LlmTier): PeekedLlmRoute | null {
  const resolved = resolveRoute(task, tier);
  if (!resolved) return null;
  return { provider: resolved.provider, model: resolved.model, baseUrl: resolved.baseUrl };
}

export function resolveRoute(task: LlmTask, tier: LlmTier): ResolvedLlmRoute | null {
  const first = resolveRouteChain(task, tier)[0];
  if (!first) return null;
  const { role, ...route } = first;
  void role;
  return route;
}

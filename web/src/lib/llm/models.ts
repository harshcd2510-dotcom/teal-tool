/**
 * Model Lab catalog: the models a developer can pick while testing.
 *
 * This is a test harness, not a creator setting. Creators still get Auto
 * (llm-router-bar.md). The picker only renders when the Model Lab is on
 * (development, or TEAL_MODEL_LAB=1 on staging).
 *
 * Pure data so client components can import the labels.
 */

export type LabVendor = "deepseek" | "zai" | "gemini" | "openai" | "anthropic" | "hemmingway";

/** How the vendor wants reasoning switched on in an OpenAI-style request. */
export type LabReasoning =
  | "deepseek" // thinking: { type: "enabled" }, reasoning_effort
  | "zai" // thinking: { type: "enabled" } (cannot be disabled on 5.3)
  | "effort" // reasoning_effort: "high" (OpenAI, Gemini compat)
  | "anthropic" // adaptive thinking is on by default; no temperature
  | "none";

export type LabModel = {
  id: string;
  label: string;
  /** One short line for the picker. */
  blurb: string;
  vendor: LabVendor;
  model: string;
  baseUrl: string;
  apiKeyEnv: string;
  /** Used when the vendor key is missing but OPENROUTER_API_KEY is set. */
  openrouterSlug?: string;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  reasoning: LabReasoning;
  /** Reasoning models reject a non-default temperature. */
  omitTemperature: boolean;
  /** OpenAI reasoning models take max_completion_tokens, not max_tokens. */
  maxTokensField: "max_tokens" | "max_completion_tokens";
};

export const MODEL_LAB_AUTO = "auto";

/**
 * Prices are USD per 1M tokens (list, cache-miss) as published 2026-09-29.
 * Each model id and base URL can be overridden with
 * TEAL_LAB_<ID>_MODEL / TEAL_LAB_<ID>_BASE_URL (id upper-cased, dashes → _).
 */
export const LAB_MODELS: readonly LabModel[] = [
  {
    id: "deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash",
    blurb: "Current default · thinking on",
    vendor: "deepseek",
    model: "deepseek-flash",
    baseUrl: "https://api.deepseek.com",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    inputUsdPerMillion: 0.44,
    outputUsdPerMillion: 1.32,
    reasoning: "deepseek",
    omitTemperature: false,
    maxTokensField: "max_tokens",
  },
  {
    id: "glm-5.3-flash",
    label: "GLM 5.3 Flash",
    blurb: "Z.ai · cheapest · thinking on",
    vendor: "zai",
    model: "glm-5.3-flash",
    baseUrl: "https://api.z.ai/api/paas/v4",
    apiKeyEnv: "ZAI_API_KEY",
    openrouterSlug: "z-ai/glm-5.3-flash",
    inputUsdPerMillion: 0.06,
    outputUsdPerMillion: 0.2,
    reasoning: "zai",
    omitTemperature: false,
    maxTokensField: "max_tokens",
  },
  {
    id: "glm-5.3",
    label: "GLM 5.3",
    blurb: "Z.ai · full reasoning model",
    vendor: "zai",
    model: "glm-5.3",
    baseUrl: "https://api.z.ai/api/paas/v4",
    apiKeyEnv: "ZAI_API_KEY",
    openrouterSlug: "z-ai/glm-5.3",
    inputUsdPerMillion: 0.37,
    outputUsdPerMillion: 1.14,
    reasoning: "zai",
    omitTemperature: false,
    maxTokensField: "max_tokens",
  },
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    blurb: "Google · high thinking",
    vendor: "gemini",
    model: "gemini-3.8-flash",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKeyEnv: "GEMINI_API_KEY",
    openrouterSlug: "google/gemini-3.8-flash",
    inputUsdPerMillion: 0.75,
    outputUsdPerMillion: 3.75,
    reasoning: "effort",
    omitTemperature: false,
    maxTokensField: "max_tokens",
  },
  {
    id: "gpt-6-luna",
    label: "GPT-6 Luna",
    blurb: "OpenAI · high effort",
    vendor: "openai",
    model: "gpt-6-luna",
    baseUrl: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    openrouterSlug: "openai/gpt-6-luna",
    inputUsdPerMillion: 0.1,
    outputUsdPerMillion: 0.5,
    reasoning: "effort",
    omitTemperature: true,
    maxTokensField: "max_completion_tokens",
  },
  {
    id: "sonnet-5.5",
    label: "Claude Sonnet 5.5",
    blurb: "Anthropic · adaptive thinking",
    vendor: "anthropic",
    model: "claude-sonnet-5-5",
    baseUrl: "https://api.anthropic.com/v1",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    openrouterSlug: "anthropic/claude-sonnet-5.5",
    inputUsdPerMillion: 2,
    outputUsdPerMillion: 10,
    reasoning: "anthropic",
    omitTemperature: true,
    maxTokensField: "max_tokens",
  },
  {
    id: "gpt-6.1-sol",
    label: "GPT-6.1 Sol",
    blurb: "OpenAI · top reasoning",
    vendor: "openai",
    model: "gpt-6.1-sol",
    baseUrl: "https://api.openai.com/v1",
    apiKeyEnv: "OPENAI_API_KEY",
    openrouterSlug: "openai/gpt-6.1-sol",
    // OpenRouter list price 2026-10-01.
    inputUsdPerMillion: 2,
    outputUsdPerMillion: 10,
    reasoning: "effort",
    omitTemperature: true,
    maxTokensField: "max_completion_tokens",
  },
  {
    id: "opus-5.5",
    label: "Claude Opus 5.5",
    blurb: "Anthropic · top model",
    vendor: "anthropic",
    model: "claude-opus-5-5",
    baseUrl: "https://api.anthropic.com/v1",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    openrouterSlug: "anthropic/claude-opus-5.5",
    // OpenRouter list price 2026-10-01.
    inputUsdPerMillion: 4,
    outputUsdPerMillion: 20,
    reasoning: "anthropic",
    omitTemperature: true,
    maxTokensField: "max_tokens",
  },
  {
    id: "hemmingway-1",
    label: "Hemmingway-1",
    blurb: "Writing model · most human prose",
    vendor: "hemmingway",
    model: "hemmingway-27b",
    baseUrl: "https://hemmingway.io/v1",
    apiKeyEnv: "HEMMINGWAY_API_KEY",
    inputUsdPerMillion: 0.24,
    outputUsdPerMillion: 0.9,
    reasoning: "none",
    omitTemperature: false,
    maxTokensField: "max_tokens",
  },
];

export function labModelById(id: string | null | undefined): LabModel | undefined {
  return id ? LAB_MODELS.find((model) => model.id === id) : undefined;
}

export function labLabel(id: string | null | undefined): string {
  if (!id || id === MODEL_LAB_AUTO) return "Auto";
  return labModelById(id)?.label ?? id;
}

export function labEnvPrefix(id: string): string {
  return `TEAL_LAB_${id.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
}

/** What the picker shows for each model. */
export type LabOption = { id: string; label: string; blurb: string; ready: boolean };

import "server-only";

import { labEnvPrefix, labModelById, type LabModel } from "./models.ts";
import type { LlmRoute, RoutedLlmAttempt } from "./routes.ts";

function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

export type CatalogKey = { apiKey: string; baseUrl: string; model: string; viaOpenRouter: boolean };

/** The vendor key first, else OpenRouter for models it carries. Null when neither is set. */
export function catalogKey(model: LabModel): CatalogKey | null {
  const prefix = labEnvPrefix(model.id);
  const direct = env(model.apiKeyEnv);
  if (direct) {
    return {
      apiKey: direct,
      baseUrl: (env(`${prefix}_BASE_URL`) ?? model.baseUrl).replace(/\/$/, ""),
      model: env(`${prefix}_MODEL`) ?? model.model,
      viaOpenRouter: false,
    };
  }
  const router = env("OPENROUTER_API_KEY");
  if (router && model.openrouterSlug) {
    return {
      apiKey: router,
      baseUrl: "https://openrouter.ai/api/v1",
      model: env(`${prefix}_OPENROUTER_MODEL`) ?? model.openrouterSlug,
      viaOpenRouter: true,
    };
  }
  return null;
}

/** Reasoning models think before they answer: give them room so JSON is not cut off. */
const MIN_OUTPUT_TOKENS = 8000;
const TIMEOUT_MS: Record<RoutedLlmAttempt["role"], number> = {
  lab: 150_000,
  plan: 120_000,
  best: 150_000,
  primary: 120_000,
  cheaper: 120_000,
};

/** A callable attempt for a catalog model (Model Lab pick, plan route or Best route). */
export function resolveCatalogAttempt(
  modelOrId: LabModel | string,
  template: LlmRoute,
  role: "lab" | "plan" | "best",
): RoutedLlmAttempt | null {
  const model = typeof modelOrId === "string" ? labModelById(modelOrId) : modelOrId;
  if (!model) return null;
  const key = catalogKey(model);
  if (!key) return null;
  return {
    provider: key.viaOpenRouter ? "openrouter" : model.vendor,
    model: key.model,
    baseUrl: key.baseUrl,
    apiKeyEnv: key.viaOpenRouter ? "OPENROUTER_API_KEY" : model.apiKeyEnv,
    apiKey: key.apiKey,
    inputUsdPerMillion: model.inputUsdPerMillion,
    outputUsdPerMillion: model.outputUsdPerMillion,
    timeoutMs: Math.max(template.timeoutMs, TIMEOUT_MS[role]),
    maxOutputTokens: Math.max(template.maxOutputTokens, MIN_OUTPUT_TOKENS),
    expectedOutputTokens: template.expectedOutputTokens,
    thinking: model.reasoning === "none" ? "default" : "enabled",
    labId: model.id,
    reasoning: key.viaOpenRouter ? "effort" : model.reasoning,
    omitTemperature: model.omitTemperature,
    maxTokensField: key.viaOpenRouter ? "max_tokens" : model.maxTokensField,
    role,
  };
}

/** Catalog ids in order, skipping models without a key. */
export function resolveCatalogChain(ids: readonly string[], template: LlmRoute, role: "plan" | "best"): RoutedLlmAttempt[] {
  return ids.map((id) => resolveCatalogAttempt(id, template, role)).filter((route): route is RoutedLlmAttempt => route != null);
}

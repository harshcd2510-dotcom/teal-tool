import type { AnyLlmRoute } from "./routes.ts";

type Env = Record<string, string | undefined>;
type OpenRouterRouteHint = { provider?: string; baseUrl?: string };

export type OpenRouterProviderPreferences = {
  data_collection: "deny";
  zdr?: true;
};

/** catalog-route.ts sets provider "openrouter" and baseUrl https://openrouter.ai/api/v1. Never guess from the model name. */
export function isOpenRouterRoute(route: OpenRouterRouteHint): boolean {
  if (route.provider === "openrouter") return true;
  const raw = route.baseUrl?.trim();
  if (!raw) return false;
  try {
    const host = new URL(raw).hostname;
    return host === "openrouter.ai" || host.endsWith(".openrouter.ai");
  } catch {
    return false;
  }
}

/**
 * OpenRouter provider object from TEAL_OPENROUTER_PRIVACY (provider-selection.md).
 * zdr (default) → data_collection deny + zdr; deny → data_collection deny; off → nothing.
 */
export function openRouterProviderPreferences(env: Env = process.env): OpenRouterProviderPreferences | undefined {
  const raw = env.TEAL_OPENROUTER_PRIVACY?.trim().toLowerCase() || "zdr";
  if (raw === "off") return undefined;
  if (raw === "deny") return { data_collection: "deny" };
  return { data_collection: "deny", zdr: true };
}

/** OpenRouter usage.cost is always on the response (usage-accounting.md); ignore non-finite / negative / strings. */
export function openRouterBilledUsd(usage: { cost?: unknown } | undefined): number | undefined {
  const cost = usage?.cost;
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : undefined;
}

export function settleActualUsd(
  route: OpenRouterRouteHint,
  usage: { cost?: unknown } | undefined,
  tokenUsd: number,
): number {
  if (!isOpenRouterRoute(route)) return tokenUsd;
  return openRouterBilledUsd(usage) ?? tokenUsd;
}

/** Pure request-body builder — safe to unit test without server-only env modules. */
export function buildChatCompletionPayload(
  route: AnyLlmRoute,
  input: { system: string; user: string; schemaName: string },
  env: Env = process.env,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: route.model,
    messages: [
      {
        role: "system",
        content: `${input.system}\n\nReturn a single JSON object that satisfies schema "${input.schemaName}". No markdown fences around the JSON.`,
      },
      { role: "user", content: input.user },
    ],
  };
  body[route.maxTokensField ?? "max_tokens"] = route.maxOutputTokens;
  if (!route.omitTemperature) body.temperature = 0.5;
  // Anthropic's OpenAI-compatible layer ignores response_format; everyone else honours it.
  if (route.reasoning !== "anthropic") body.response_format = { type: "json_object" };

  const reasoning = route.reasoning ?? (route.provider === "deepseek" ? "deepseek" : "none");
  if (reasoning === "deepseek") {
    if (route.thinking === "disabled") {
      body.thinking = { type: "disabled" };
    } else {
      body.thinking = { type: "enabled" };
      body.reasoning_effort = "high";
    }
  } else if (reasoning === "zai") {
    body.thinking = { type: "enabled" };
  } else if (reasoning === "effort") {
    body.reasoning_effort = "high";
  }

  if (isOpenRouterRoute(route)) {
    const provider = openRouterProviderPreferences(env);
    if (provider) body.provider = provider;
  }

  return body;
}

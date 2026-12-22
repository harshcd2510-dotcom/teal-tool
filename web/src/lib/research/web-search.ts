import "server-only";

import { openRouterProviderPreferences, settleActualUsd } from "../llm/chat-payload.ts";
import { labModelById } from "../llm/models.ts";
import { estimateTokensFromText, usdCost } from "../llm/spend.ts";
import { reserveSpend, settleSpend } from "../metering/ledger.ts";
import { LlmBudgetError } from "../llm/types.ts";
import { UsageLimitError } from "../metering/errors.ts";
import { parseWebSearchResponse, type WebCitation } from "./web-citations.ts";

/**
 * Web search for Produce Research and the Research tool (2026-10-08):
 * OpenRouter's web plugin, so every article link comes from a real search result, never from the
 * model's memory. One call per Produce Research; the Research tool runs a few focused calls.
 * Off (null) without OPENROUTER_API_KEY or with TEAL_RESEARCH_WEB=off; Research then runs without links.
 */

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL_ID = "gemini-3.8-flash";
const MAX_RESULTS = 6;
const TIMEOUT_MS = 45_000;
/** Six search results (about $0.024) plus a short answer from a flash model. */
const ESTIMATED_USD = 0.03;

export type WebResearch = { notes: string; citations: WebCitation[] };

/** One search's focus. The Research tool runs a few focused searches; Produce runs the default. */
export type WebSearchOptions = { system?: string; maxResults?: number };

export function webResearchEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.OPENROUTER_API_KEY?.trim()) && env.TEAL_RESEARCH_WEB?.trim().toLowerCase() !== "off";
}

function webModelSlug(): { slug: string; inputUsd: number; outputUsd: number } {
  const override = process.env.TEAL_RESEARCH_WEB_MODEL?.trim();
  const model = labModelById(DEFAULT_MODEL_ID);
  return {
    slug: override || model?.openrouterSlug || "google/gemini-3.8-flash",
    inputUsd: model?.inputUsdPerMillion ?? 0.75,
    outputUsd: model?.outputUsdPerMillion ?? 3.75,
  };
}

const SYSTEM = `You research topics for a YouTube creator before they write a video.
Search the web and write compact research notes about the topic:
- what a viewer needs to understand, in plain words
- concrete facts, numbers and dates, each with the site it came from
- short, quotable lines from real people (name who said it)
- disagreements or common misconceptions
- questions people actually ask about it
Prefer recent, primary and reputable sources. Never invent a number, a quote or a source.
Plain text, at most 450 words.`;

/** One web search for this topic. Null when web research is off or the search failed. */
export async function webResearch(query: string, options: WebSearchOptions = {}): Promise<WebResearch | null> {
  const q = query.trim().slice(0, 400);
  if (!q || !webResearchEnabled()) return null;
  const apiKey = process.env.OPENROUTER_API_KEY!.trim();
  const model = webModelSlug();
  const system = options.system ?? SYSTEM;
  const maxResults = Math.min(10, Math.max(1, options.maxResults ?? MAX_RESULTS));
  const user = `Topic: ${q}`;
  const promptTokens = estimateTokensFromText(`${system}\n${user}`);

  let reservationId: string;
  try {
    const reservation = await reserveSpend({
      provider: "openrouter",
      model: model.slug,
      task: "research",
      tier: "instant",
      estimatedUsd: ESTIMATED_USD,
      promptTokens,
    });
    if (reservation === "cap") return null;
    reservationId = reservation.id;
  } catch (error) {
    // A used-up pool stops the stage like any other model call; the dev ceiling just skips the web.
    if (error instanceof UsageLimitError) throw error;
    if (error instanceof LlmBudgetError) return null;
    throw error;
  }

  const body: Record<string, unknown> = {
    model: model.slug,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    plugins: [{ id: "web", max_results: maxResults }],
    max_tokens: 1500,
    temperature: 0.2,
  };
  const provider = openRouterProviderPreferences();
  if (provider) body.provider = provider;

  try {
    const response = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      await settleSpend(reservationId, { status: "error", actualUsd: null, promptTokens, completionTokens: 0, note: `web search http ${response.status}` });
      return null;
    }
    const payload = (await response.json()) as { usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: unknown } };
    const parsed = parseWebSearchResponse(payload);
    const completionTokens = payload.usage?.completion_tokens ?? 0;
    const tokenUsd = usdCost({
      promptTokens: payload.usage?.prompt_tokens ?? promptTokens,
      completionTokens,
      inputUsdPerMillion: model.inputUsd,
      outputUsdPerMillion: model.outputUsd,
    });
    await settleSpend(reservationId, {
      status: parsed ? "ok" : "error",
      actualUsd: settleActualUsd({ provider: "openrouter" }, payload.usage, tokenUsd + ESTIMATED_USD),
      promptTokens: payload.usage?.prompt_tokens ?? promptTokens,
      completionTokens,
      note: parsed ? `web search · ${parsed.citations.length} sources` : "web search: no answer",
    });
    return parsed;
  } catch {
    await settleSpend(reservationId, { status: "error", actualUsd: ESTIMATED_USD, promptTokens, completionTokens: 0, note: "web search failed" });
    return null;
  }
}

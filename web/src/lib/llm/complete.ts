import "server-only";

import { buildChatCompletionPayload, settleActualUsd } from "./chat-payload.ts";
import { taskWantsHumanVoice, withHouseStyle } from "./house-style.ts";
import { humanizeJson } from "./humanize.ts";
import { activeLabModel, noteLabAnswer, noteLabFailure, resolveLabAttempt } from "./model-lab.ts";
import { LLM_TASK_ROUTES, resolveRouteChain, type RoutedLlmAttempt } from "./routes.ts";
import { bestChain, decideRoute, mergeChains, planChain, planRoutingEnabled, taskEnvOverride, type RouteDecision } from "./plan-routing.ts";
import { activeBest, noteBestAnswer } from "./best.ts";
import { estimateTokensFromText, usdCost } from "./spend.ts";
import { noteQuality } from "./quality-log.ts";
import { poolMode, poolStatus, recordBlocked, reserveSpend, settleSpend } from "../metering/ledger.ts";
import { currentMeterUserId, runUnmetered } from "../metering/context.ts";
import { UsageLimitError } from "../metering/errors.ts";
import { LIGHT_TASKS } from "../metering/plans.ts";
import type { LlmTask, LlmTier } from "./types.ts";
import { LlmBudgetError } from "./types.ts";

function extractJsonObject(content: string): unknown {
  const trimmed = content.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(raw) as unknown;
}

type ChatUsage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
  cost?: unknown;
};

type CompleteInput = {
  system: string;
  user: string;
  schemaName: string;
  task: LlmTask;
  tier: LlmTier;
  keepPhrases?: readonly string[];
};

function estimateAttempt(route: RoutedLlmAttempt, input: CompleteInput) {
  const promptTokensEst = estimateTokensFromText(`${input.system}\n${input.user}`);
  // Cap (`maxOutputTokens`) stays on the request. Budget uses expected completion
  // so thinking-on Flash does not look more expensive than a cheaper fallback.
  const completionTokensEst = route.expectedOutputTokens;
  const estimatedUsd = usdCost({
    promptTokens: promptTokensEst,
    completionTokens: completionTokensEst,
    inputUsdPerMillion: route.inputUsdPerMillion,
    outputUsdPerMillion: route.outputUsdPerMillion,
  });
  return { promptTokensEst, completionTokensEst, estimatedUsd };
}

async function completeOnRoute<T>(
  route: RoutedLlmAttempt,
  input: CompleteInput,
  estimates: { promptTokensEst: number; completionTokensEst: number; estimatedUsd: number },
  reservationId: string,
  tryingCheaper: boolean,
): Promise<T> {
  const { promptTokensEst, completionTokensEst, estimatedUsd } = estimates;
  const suffix = tryingCheaper ? "; trying cheaper" : "";
  const url = `${route.baseUrl}/chat/completions`;
  const body = buildChatCompletionPayload(route, input);
  const startedAt = Date.now();

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${route.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(route.timeoutMs),
    });
  } catch (error) {
    await settleSpend(reservationId, {
      status: "error",
      actualUsd: estimatedUsd,
      promptTokens: promptTokensEst,
      completionTokens: 0,
      note:
        error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
          ? `timeout${suffix}`
          : `network${suffix}`,
    });
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new Error("LLM request timed out");
    }
    throw new Error("LLM request failed");
  }

  if (!response.ok) {
    await settleSpend(reservationId, {
      status: "error",
      actualUsd: null,
      promptTokens: promptTokensEst,
      completionTokens: 0,
      note: `http ${response.status}${suffix}`,
    });
    // Model Lab shows the vendor's reason (wrong model id, bad key) next to the reply.
    const detail = route.role === "lab" ? (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 160) : "";
    throw new Error(`LLM request failed (${response.status})${detail ? ` ${detail}` : ""}`);
  }

  let payload: {
    choices?: Array<{ message?: { content?: unknown } }>;
    usage?: ChatUsage;
  };
  try {
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Invalid response envelope");
    }
    payload = value as typeof payload;
  } catch {
    // The provider may have generated billable tokens even when its response
    // cannot be decoded. Settle the reservation before trying another route.
    await settleSpend(reservationId, {
      status: "error",
      actualUsd: estimatedUsd,
      promptTokens: promptTokensEst,
      completionTokens: completionTokensEst,
      note: `invalid response${suffix}`,
    });
    throw new Error("LLM returned an invalid response");
  }
  const validTokens = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
  const promptTokens = validTokens(payload.usage?.prompt_tokens, promptTokensEst);
  const completionTokens = validTokens(payload.usage?.completion_tokens, completionTokensEst);
  const tokenUsd = usdCost({
    promptTokens,
    completionTokens,
    inputUsdPerMillion: route.inputUsdPerMillion,
    outputUsdPerMillion: route.outputUsdPerMillion,
  });
  const actualUsd = settleActualUsd(route, payload.usage, tokenUsd);

  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    await settleSpend(reservationId, {
      status: "error",
      actualUsd,
      promptTokens,
      completionTokens,
      note: `empty content${suffix}`,
    });
    throw new Error("LLM returned empty content");
  }

  let parsed: unknown;
  try {
    parsed = extractJsonObject(content);
  } catch {
    await settleSpend(reservationId, {
      status: "error",
      actualUsd,
      promptTokens,
      completionTokens,
      note: `invalid json${suffix}`,
    });
    throw new Error("LLM returned invalid JSON");
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    await settleSpend(reservationId, {
      status: "error",
      actualUsd,
      promptTokens,
      completionTokens,
      note: `non-object json${suffix}`,
    });
    throw new Error("LLM did not return a JSON object");
  }

  await settleSpend(reservationId, {
    status: "ok",
    actualUsd,
    promptTokens,
    completionTokens,
    note:
      route.routeNote ??
      (route.role === "cheaper" ? "cheaper fallback" : route.role === "lab" ? `model lab ${route.labId}` : undefined),
  });
  noteLabAnswer({ labId: route.labId, provider: route.provider, model: route.model, ms: Date.now() - startedAt });

  return (taskWantsHumanVoice(input.task) ? humanizeJson(parsed, undefined, input.keepPhrases) : parsed) as T;
}

/** The original request, the answer that was rejected and why: the model fixes its own miss. */
export function repairUserPrompt(user: string, rejected: unknown, reason: string): string {
  let previous = "";
  try {
    previous = JSON.stringify(rejected);
  } catch {
    previous = String(rejected);
  }
  if (previous.length > 12000) previous = `${previous.slice(0, 12000)}…`;
  return `${user}\n\n---\nYOUR PREVIOUS ANSWER was rejected because it did not follow the required format:\n${reason.trim() || "it did not match the required JSON shape"}\n\nYour previous answer:\n${previous}\n\nReturn the complete corrected JSON object. Keep everything that was right; fix only what is listed.`;
}

function noteRepaired(input: { task: LlmTask; schemaName: string }) {
  noteQuality({ task: input.task, schemaName: input.schemaName, outcome: "repaired", issues: [] });
}

/**
 * Tries the Best chain as system spend. Null when no Best model gave an answer the caller accepts:
 * an answer the caller would reject (and replace with a template) is not counted as a Best answer.
 */
async function completeOnBest<T>(
  chain: RoutedLlmAttempt[],
  call: CompleteInput,
  tier: LlmTier,
  accept?: (value: unknown) => boolean,
): Promise<{ value: T } | null> {
  for (const route of chain) {
    const estimates = estimateAttempt(route, call);
    const key = { provider: route.provider, model: route.model, task: call.task, tier };
    let reservationId: string;
    try {
      const reservation = await runUnmetered(() =>
        reserveSpend({ ...key, estimatedUsd: estimates.estimatedUsd, promptTokens: estimates.promptTokensEst }),
      );
      if (reservation === "cap") continue;
      reservationId = reservation.id;
    } catch (error) {
      if (!(error instanceof LlmBudgetError)) throw error;
      await runUnmetered(() =>
        recordBlocked({ ...key, estimatedUsd: estimates.estimatedUsd, promptTokens: estimates.promptTokensEst, note: "best mode refused before provider call" }),
      );
      continue;
    }
    try {
      const value = await completeOnRoute<T>(route, call, estimates, reservationId, true);
      if (accept && !accept(value)) continue;
      noteBestAnswer();
      return { value };
    } catch {
      // Next Best model, then Auto.
    }
  }
  return null;
}

export async function completeJson<T>(input: {
  system: string;
  user: string;
  schemaName: string;
  task: LlmTask;
  tier?: LlmTier;
  /** The creator's own words, for routing chat requests (defaults to the end of `user`). */
  routeText?: string;
  /** The caller's validation: a Best answer it would reject goes to the next model and isn't charged. */
  accept?: (value: unknown) => boolean;
  /** The creator's own phrases (voice profile): the humanizer leaves them as written. */
  keepPhrases?: readonly string[];
  /**
   * Why `accept` rejected an answer, in words the model can act on. With it, a rejected answer is
   * sent back once to the same model with the reason before the next model is tried.
   */
  explain?: (value: unknown) => string;
}): Promise<T> {
  const tier = input.tier ?? "instant";
  const { accept, explain, ...rest } = input;
  const call = { ...rest, tier, system: withHouseStyle(input.task, input.system) };
  const template = LLM_TASK_ROUTES[input.task].primary;
  const autoChain: RoutedLlmAttempt[] = resolveRouteChain(input.task, tier);
  // Model Lab: the developer pick answers first; Auto stays behind it as the fallback.
  const lab = activeLabModel();
  const labAttempt = lab ? resolveLabAttempt(lab, template) : null;
  if (!labAttempt && lab) noteLabFailure(`${lab.label} has no API key (${lab.apiKeyEnv})`);

  let decided: Promise<RouteDecision> | null = null;
  const decide = () => (decided ??= decideRoute(input.task, input));

  // Best mode: credits pay, so the top models answer first as system spend (not the usage pool).
  // A Model Lab pick still wins; if every Best model fails, Auto below answers on the pool.
  if (activeBest(input.task) && !labAttempt) {
    const answered = await completeOnBest<T>(bestChain((await decide()).cls, template), call, tier, accept);
    if (answered) return answered.value;
  }

  // Creator work is metered: a used-up pool refuses before any provider call, and chat-like
  // tasks keep working in light mode on the cheapest route.
  const userId = currentMeterUserId();
  const planned = Boolean(userId) && planRoutingEnabled() && !taskEnvOverride(input.task);
  const status = userId ? await poolStatus(userId) : null;
  let mode: "normal" | "light" | "blocked" =
    userId && status && (status.dayExhausted || status.monthExhausted) ? await poolMode(userId, input.task) : "normal";
  if (mode === "blocked") {
    throw new UsageLimitError(
      status!.monthExhausted ? "month" : "day",
      status!.monthExhausted ? status!.monthResetsAt : status!.dayResetsAt,
    );
  }
  // Classify (a paid Jev call for chat tasks) only once the pool lets the call run on the plan table.
  const decision = planned && mode === "normal" ? await decide() : null;
  // Auto by plan: the route for this class and stakes, stepping down as the pool runs low. The
  // plain Auto chain always follows as the last fallback. Light mode keeps Plan 1's cheapest-first.
  const planRoutes =
    status && decision && mode === "normal"
      ? planChain({ plan: status.plan, decision, dayLeftPct: status.dayLeftPct, monthLeftPct: status.monthLeftPct }, template).routes
      : [];
  const chain = mergeChains(labAttempt ? [labAttempt] : [], planRoutes, autoChain);
  if (chain.length === 0) {
    throw new Error("No LLM provider key is set");
  }

  const failed = new Set<RoutedLlmAttempt>();
  const orderCheapestFirst = () => {
    const hadLab = chain.some((route) => route.role === "lab");
    // Light mode tries the cheapest model first and the next cheapest as backup (one provider down
    // doesn't stop chat); the light-mode daily cap bounds the spend. A route that already failed
    // this call isn't tried again.
    const usable = chain.filter((route) => !failed.has(route));
    usable.sort((a, b) => a.outputUsdPerMillion - b.outputUsdPerMillion);
    chain.splice(0, chain.length, ...usable);
    if (hadLab && chain[0]?.role !== "lab") noteLabFailure(`${lab?.label ?? "Model Lab"} not first: usage is in light mode`);
  };
  if (mode === "light") orderCheapestFirst();

  let lastError: unknown = new Error("No LLM provider key is set");
  let lastBudget: LlmBudgetError | null = null;
  let attemptedProvider = false;
  // A rejected answer gets one repair call on the same route (the model sees its answer and what was
  // wrong) before the chain moves on. Most misses are small: one item too many, a timing off by seconds.
  let repair: { route: RoutedLlmAttempt; call: typeof call } | null = null;

  for (let i = 0; i < chain.length; i += 1) {
    const route = chain[i]!;
    const thisCall: typeof call = repair?.route === route ? repair.call : call;
    repair = null;
    const isRepair = thisCall !== call;
    const estimates = estimateAttempt(route, thisCall);
    let reservationId: string;
    try {
      const reservation = await reserveSpend({
        provider: route.provider,
        model: route.model,
        task: input.task,
        tier,
        estimatedUsd: estimates.estimatedUsd,
        promptTokens: estimates.promptTokensEst,
        light: mode === "light",
      });
      if (reservation === "cap") throw new Error("Unexpected image cap on a text call");
      reservationId = reservation.id;
    } catch (error) {
      if (error instanceof UsageLimitError) {
        // The last cents of the pool don't fit this call: chat drops to light mode instead of failing.
        if (mode === "normal" && error.scope !== "light" && LIGHT_TASKS.includes(input.task)) {
          mode = "light";
          repair = null;
          orderCheapestFirst();
          i = -1;
          continue;
        }
        throw error;
      }
      if (error instanceof LlmBudgetError) {
        lastBudget = error;
        await recordBlocked({
          provider: route.provider,
          model: route.model,
          task: input.task,
          tier,
          estimatedUsd: estimates.estimatedUsd,
          promptTokens: estimates.promptTokensEst,
          note: "refused before provider call",
        });
        continue;
      }
      throw error;
    }

    attemptedProvider = true;
    const tryingCheaper = i < chain.length - 1;
    try {
      const value = await completeOnRoute<T>(route, thisCall, estimates, reservationId, tryingCheaper);
      if (!accept || accept(value)) {
        if (isRepair) noteRepaired(input);
        return value;
      }
      lastError = new Error("LLM answer did not match the required shape");
      if (!isRepair && explain) {
        repair = { route, call: { ...call, user: repairUserPrompt(call.user, value, explain(value)) } };
        i -= 1;
        continue;
      }
      failed.add(route);
    } catch (error) {
      lastError = error;
      failed.add(route);
      if (route.role === "lab") {
        noteLabFailure(`${lab?.label ?? route.model}: ${error instanceof Error ? error.message : "failed"}`);
      }
    }
  }

  if (!attemptedProvider && lastBudget) {
    throw lastBudget;
  }
  throw lastError;
}

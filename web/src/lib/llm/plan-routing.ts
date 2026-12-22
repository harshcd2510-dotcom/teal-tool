import "server-only";

import { runUnmetered } from "../metering/context.ts";
import { reserveSpend, settleSpend } from "../metering/ledger.ts";
import type { PlanId } from "../metering/plans.ts";
import { resolveCatalogChain } from "./catalog-route.ts";
import {
  JEV_DEFAULT_MODEL,
  classifyForRouting,
  defaultRouterClassifier,
  type RouteLabels,
  type RouterClassifier,
} from "./classifier.ts";
import { estimateTokensFromText } from "./spend.ts";
import {
  CLASSIFIED_TASKS,
  bestRouteModels,
  planRouteModels,
  poolBand,
  routeClassForLabels,
  taskRouteClass,
  type PoolBand,
  type RouteClass,
  type RouteStakes,
} from "./route-table.ts";
import { taskEnvName, type LlmRoute, type RoutedLlmAttempt } from "./routes.ts";
import type { LlmTask } from "./types.ts";

function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

/** Per-plan routing for metered creator calls. TEAL_PLAN_ROUTING=0 keeps the plain Auto chain. */
export function planRoutingEnabled(): boolean {
  return env("TEAL_PLAN_ROUTING") !== "0";
}

/** JR3: a per-task provider or model env wins for that task, so the plan table stands aside. */
export function taskEnvOverride(task: LlmTask): boolean {
  return Boolean(env(taskEnvName(task, "PROVIDER")) || env(taskEnvName(task, "MODEL")));
}

export type RouteDecision = {
  cls: RouteClass;
  stakes: RouteStakes;
  labels?: RouteLabels;
};

const ROUTE_TEXT_TAIL = 1500;

/**
 * Fallback ledger price for one Jev request, used only when OpenRouter's response has no `usage.cost`
 * (TEAL_JEV_USD overrides). A typical three-question call is ~630 tokens at $0.000000042/token
 *; a live call on 2026-10-03 billed $0.0000158.
 */
const JEV_ESTIMATED_USD = 0.00003;

function jevUsd(): number {
  const raw = Number(env("TEAL_JEV_USD"));
  return Number.isFinite(raw) && raw >= 0 && env("TEAL_JEV_USD") ? raw : JEV_ESTIMATED_USD;
}

/**
 * Jev is a paid request: it is reserved and settled as system spend like any provider call. A refused
 * reservation (dev ceiling) throws, and the router answers with the heuristic instead.
 */
export function meteredClassifier(inner: RouterClassifier, task: LlmTask): RouterClassifier {
  return {
    name: inner.name,
    async classify(text, signal) {
      const key = { provider: "openrouter" as const, model: env("TEAL_JEV_MODEL") ?? JEV_DEFAULT_MODEL, task, tier: "instant" as const };
      const usd = jevUsd();
      const reservation = await runUnmetered(() =>
        reserveSpend({ ...key, estimatedUsd: usd, promptTokens: estimateTokensFromText(text) }),
      );
      if (reservation === "cap") throw new Error("Jev reservation refused");
      try {
        const labels = await inner.classify(text, signal);
        await settleSpend(reservation.id, { status: "ok", actualUsd: labels.costUsd ?? usd, note: "jev route" });
        return labels;
      } catch (error) {
        // The request may have been billed (e.g. we stopped waiting): count it.
        await settleSpend(reservation.id, { status: "error", actualUsd: usd, note: "jev route failed" });
        throw error;
      }
    },
  };
}

/** Class and stakes for a call: chat tasks are classified (Jev or heuristic), engine tasks are fixed. */
export async function decideRoute(task: LlmTask, input: { routeText?: string; user: string }): Promise<RouteDecision> {
  if (!CLASSIFIED_TASKS.includes(task)) return { cls: taskRouteClass(task), stakes: "medium" };
  const text = input.routeText?.trim() || input.user.slice(-ROUTE_TEXT_TAIL);
  const jev = defaultRouterClassifier();
  const labels = await classifyForRouting(text, { classifier: jev ? meteredClassifier(jev, task) : null });
  return { cls: routeClassForLabels(labels), stakes: labels.stakes, labels };
}

export function planChain(
  input: { plan: PlanId; decision: RouteDecision; dayLeftPct: number; monthLeftPct: number },
  template: LlmRoute,
): { band: PoolBand; routes: RoutedLlmAttempt[] } {
  const band = poolBand(input.dayLeftPct, input.monthLeftPct);
  const { cls, stakes, labels } = input.decision;
  const ids = planRouteModels({ plan: input.plan, cls, stakes, band, hemmingway: env("TEAL_ROUTE_HEMMINGWAY") === "1" });
  const note = `plan ${input.plan} ${cls}/${stakes}/${band}${labels ? ` · ${labels.source}` : ""}`;
  const routes = resolveCatalogChain(ids, template, "plan").map((route, i) => ({
    ...route,
    routeNote: i === 0 ? note : `${note} · fallback`,
  }));
  return { band, routes };
}

export function bestChain(cls: RouteClass, template: LlmRoute): RoutedLlmAttempt[] {
  return resolveCatalogChain(bestRouteModels(cls), template, "best").map((route) => ({
    ...route,
    routeNote: `best mode ${cls}`,
  }));
}

function sameEndpoint(a: RoutedLlmAttempt, b: RoutedLlmAttempt): boolean {
  return a.provider === b.provider && a.model === b.model && a.baseUrl === b.baseUrl;
}

/** Concatenate chains in order, dropping later duplicates of the same endpoint and model. */
export function mergeChains(...chains: RoutedLlmAttempt[][]): RoutedLlmAttempt[] {
  const out: RoutedLlmAttempt[] = [];
  for (const route of chains.flat()) {
    if (!out.some((item) => sameEndpoint(item, route))) out.push(route);
  }
  return out;
}

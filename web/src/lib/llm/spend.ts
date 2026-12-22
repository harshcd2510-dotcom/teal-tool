import type { LlmTask, SpendProvider } from "./types.ts";

// Pure spend helpers. The ledger itself lives in Postgres: see lib/metering/ledger.ts.

export const DEFAULT_BUDGET_INR = 400;
export const DEFAULT_USD_INR = 88;

export type SpendStatus = "ok" | "blocked" | "error";

export type LlmSpendSnapshot = {
  capInr: number;
  spentInr: number;
  remainingInr: number;
  override: boolean;
  okCalls: number;
  last?: {
    at: string;
    provider: SpendProvider;
    model: string;
    task: LlmTask;
    actualInr: number | null;
    estimatedInr: number;
  };
};

export function budgetCapInr(): number {
  const raw = process.env.TEAL_LLM_BUDGET_INR?.trim();
  if (!raw) return DEFAULT_BUDGET_INR;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_BUDGET_INR;
}

export function usdInrRate(): number {
  const raw = process.env.TEAL_USD_INR?.trim();
  if (!raw) return DEFAULT_USD_INR;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_USD_INR;
}

export function isBudgetOverride(): boolean {
  const value = process.env.TEAL_LLM_BUDGET_OVERRIDE?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

/**
 * The global ₹ ceiling is a developer safety limit, not part of the product. It is on in development and
 * tests, off in production (creators are limited by their usage pool instead) unless TEAL_LLM_BUDGET_INR is
 * set explicitly there, and always off with TEAL_LLM_BUDGET_OVERRIDE=1.
 */
export function devCeilingActive(): boolean {
  if (isBudgetOverride()) return false;
  if (process.env.NODE_ENV !== "production") return true;
  return Boolean(process.env.TEAL_LLM_BUDGET_INR?.trim());
}

export function estimateTokensFromText(text: string): number {
  const chars = text.length;
  return Math.max(1, Math.ceil(chars / 4));
}

export function usdCost(input: {
  promptTokens: number;
  completionTokens: number;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
}): number {
  return (
    (Math.max(0, input.promptTokens) / 1_000_000) * input.inputUsdPerMillion +
    (Math.max(0, input.completionTokens) / 1_000_000) * input.outputUsdPerMillion
  );
}

export function inrFromUsd(usd: number): number {
  return Math.max(0, usd) * usdInrRate();
}

export function roundInr(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function formatInr(value: number): string {
  return `₹${value.toFixed(2)}`;
}

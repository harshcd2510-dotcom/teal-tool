import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as schema from "../db/schema.ts";
import { chargeHold, creditBalance, holdCredits, refundHold } from "../metering/credits.ts";
import { catalogKey } from "./catalog-route.ts";
import { labModelById } from "./models.ts";
import { BEST_MODEL_IDS, BEST_PRICES, BEST_TASKS, type BestOffer, type BestSize } from "./route-table.ts";
import type { LlmTask } from "./types.ts";

/**
 * Best mode: a per-run choice paid in premium credits — never a model picker.
 *
 * Credits are held before the run, charged only when a Best model answered, refunded otherwise.
 * Inside the run, Best tasks try Opus 5.5 / GPT-6.1 Sol first and that spend is system spend:
 * credits pay for it, the usage pool is not charged. If the Best models fail, the call falls back
 * to Auto on the pool like any other call, and the credits come back.
 */
type BestStore = {
  userId: string;
  bestAnswers: number;
  /** The model tasks this run upgrades: every Best task, or fewer when a tool narrows them (Metadata). */
  tasks: readonly LlmTask[];
  /** A Best Produce held at the voice price: its Script stage also runs the creator-voice pass. */
  voicePass: boolean;
};

const bestStorage = new AsyncLocalStorage<BestStore>();

export function activeBest(task: LlmTask): BestStore | null {
  const store = bestStorage.getStore();
  return store && store.tasks.includes(task) ? store : null;
}

export function noteBestAnswer(): void {
  const store = bestStorage.getStore();
  if (store) store.bestAnswers += 1;
}

/** At least one Best model has a key (vendor or OpenRouter). */
export function bestModelsReady(): boolean {
  return BEST_MODEL_IDS.some((id) => {
    const model = labModelById(id);
    return model ? catalogKey(model) != null : false;
  });
}

export type { BestOffer };

/** What the Best toggle shows: its price, and whether it can be used right now. */
export async function bestOffer(userId: string, size: BestSize): Promise<BestOffer> {
  return creditOffer(userId, BEST_PRICES[size], bestModelsReady());
}

/** A credit-priced toggle: unavailable when its models aren't set up, else ready if the balance covers it. */
export async function creditOffer(userId: string, price: number, available: boolean): Promise<BestOffer> {
  if (!available) return { price, state: "unavailable" };
  const balance = await creditBalance(userId);
  return { price, state: balance.spendable >= price ? "ready" : "no_credits" };
}

/** Runs `fn` with Best routes on for `tasks`. Returns how many calls a Best model answered. */
export async function withBestScope<T>(
  userId: string,
  fn: () => Promise<T>,
  tasks: readonly LlmTask[] = BEST_TASKS,
  options: { voicePass?: boolean } = {},
): Promise<{ value: T; bestAnswers: number }> {
  const store: BestStore = { userId, bestAnswers: 0, tasks, voicePass: options.voicePass ?? false };
  const value = await bestStorage.run(store, fn);
  return { value, bestAnswers: store.bestAnswers };
}

export type BestRun<T> = { ok: true; value: T; charged: boolean } | { ok: false; refused: "insufficient" | "unavailable" };

export function bestRefusalMessage(refused: "insufficient" | "unavailable"): string {
  return refused === "insufficient" ? "Not enough credits for Best." : "Best isn't available right now.";
}

/**
 * `delivered` says whether the Best answer reached the creator (e.g. Channel Doctor fell back to a
 * template after a reply that didn't parse). Charged only when a Best model answered and it did.
 */
export async function runBest<T>(
  input: { userId: string; size: BestSize; reason: string; tasks?: readonly LlmTask[] },
  fn: () => Promise<T>,
  options: { delivered?: (value: T) => boolean } = {},
): Promise<BestRun<T>> {
  if (!bestModelsReady()) return { ok: false, refused: "unavailable" };
  const hold = await holdCredits({ userId: input.userId, amount: BEST_PRICES[input.size], reason: input.reason });
  if ("refused" in hold) return { ok: false, refused: "insufficient" };
  let result: { value: T; bestAnswers: number };
  try {
    result = await withBestScope(input.userId, fn, input.tasks);
  } catch (error) {
    await refundHold(hold.holdId);
    throw error;
  }
  if (result.bestAnswers > 0 && (options.delivered?.(result.value) ?? true)) {
    await chargeHold(hold.holdId);
    return { ok: true, value: result.value, charged: true };
  }
  await refundHold(hold.holdId);
  return { ok: true, value: result.value, charged: false };
}

/** Whole-Produce Best: the hold is tied to the Video so the background runner can find it. */
export function produceBestReason(videoId: string): string {
  return `best:produce:${videoId}`;
}

/** A whole-Produce Best price: `produceVoice` when the Script stage also runs the creator-voice pass. */
export type ProduceBestSize = Extract<BestSize, "produce" | "produceVoice">;

/**
 * Never more than the creator saw: the voice price only when the toggle showed it. A
 * page that showed Best · 15 gets that Produce without the voice pass.
 */
export function capProduceBestSize(size: ProduceBestSize, shownPrice: unknown): ProduceBestSize {
  return size === "produceVoice" && Number(shownPrice) >= BEST_PRICES.produceVoice ? "produceVoice" : "produce";
}

export async function holdProduceBest(userId: string, videoId: string, size: ProduceBestSize = "produce"): Promise<boolean> {
  if (!bestModelsReady()) return false;
  const hold = await holdCredits({ userId, amount: BEST_PRICES[size], reason: produceBestReason(videoId) });
  return !("refused" in hold);
}

/**
 * The Video's Best hold while it is still held (not yet charged or refunded). `voicePass`: it was held at
 * the voice price, so the Script stage may run the creator-voice pass.
 */
export async function activeProduceHold(videoId: string): Promise<{ id: string; userId: string; voicePass: boolean } | null> {
  const ch = schema.creditHolds;
  const [row] = await getDb()
    .select({ id: ch.id, userId: ch.userId, amount: ch.amount })
    .from(ch)
    .where(and(eq(ch.reason, produceBestReason(videoId)), eq(ch.status, "held")))
    .limit(1);
  return row ? { id: row.id, userId: row.userId, voicePass: row.amount >= BEST_PRICES.produceVoice } : null;
}

/**
 * A Produce stage committed (its owner still held the Video) with Best answers in it: recorded on the
 * hold, so a resumed or competing worker settles from what was delivered, not from its own memory.
 */
export async function recordProduceBestAnswers(holdId: string, answers: number): Promise<void> {
  if (answers <= 0) return;
  const ch = schema.creditHolds;
  await getDb()
    .update(ch)
    .set({ bestAnswers: sql`${ch.bestAnswers} + ${answers}` })
    .where(and(eq(ch.id, holdId), eq(ch.status, "held")));
}

/**
 * Settles a Produce Best hold: charged when the whole Produce finished and a committed stage had a
 * Best answer, refunded otherwise (a failed stage, or every Best call fell back). Idempotent: a second
 * worker finishing the same Video finds the hold already settled ("noop").
 */
export async function finishProduceBest(holdId: string, outcome: "complete" | "failed"): Promise<"charged" | "refunded" | "noop"> {
  const ch = schema.creditHolds;
  const [hold] = await getDb().select({ bestAnswers: ch.bestAnswers }).from(ch).where(eq(ch.id, holdId)).limit(1);
  if (outcome === "complete" && (hold?.bestAnswers ?? 0) > 0) return (await chargeHold(holdId)) ? "charged" : "noop";
  return (await refundHold(holdId)) ? "refunded" : "noop";
}

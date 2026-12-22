import type { PlanId } from "../metering/plans.ts";
import { BEST_THUMB_CREDITS, type StandardImageModelId } from "./image-models.ts";

/**
 * Home package thumbnail defaults: Pro and Premium get 1 best
 * + 2 standard (Grok, GPT Image Medium); Starter gets 3 standard (GPT Image Medium, Grok, Grok); Muse
 * was dropped 2026-10-07. Starter and
 * Pro are asked once whether to always include a best one; the answer is a setting (`alwaysBest`,
 * null until answered). With fewer than 4 credits left, every slot is standard.
 */
export type SlotThumbPlan = { tier: "best" } | { tier: "standard"; model: StandardImageModelId };

/** What the Thumbnail tab needs: credits left for "Best · 4", and whether to ask the one-time question. */
/** `price`: credits one Best costs on this Video (the best photo model's when the face is in it). */
export type ThumbBest = { creditsLeft: number; ask: boolean; price: number };

const STANDARD_WITH_BEST: StandardImageModelId[] = ["grok", "gpt-medium"];
const STANDARD_ONLY: StandardImageModelId[] = ["gpt-medium", "grok"];

export function wantsBestThumb(plan: PlanId, alwaysBest: boolean | null): boolean {
  return alwaysBest ?? plan !== "starter";
}

export function shouldAskBestThumb(plan: PlanId, alwaysBest: boolean | null): boolean {
  return alwaysBest === null && plan !== "premium";
}

/** Slot → plan. The recommended slot goes first (it gets the best or the GPT Image one). */
export function packageThumbPlan(input: {
  plan: PlanId;
  alwaysBest: boolean | null;
  creditsLeft: number;
  slots: Array<{ slot: string; recommended: boolean | null }>;
  /** Credits one Best costs on this Video (defaults to Flare's). */
  bestPrice?: number;
}): Record<string, SlotThumbPlan> {
  const ordered = [...input.slots].sort((x, y) => Number(Boolean(y.recommended)) - Number(Boolean(x.recommended)));
  const best = wantsBestThumb(input.plan, input.alwaysBest) && input.creditsLeft >= (input.bestPrice ?? BEST_THUMB_CREDITS);
  const standard = best ? STANDARD_WITH_BEST : STANDARD_ONLY;
  const out: Record<string, SlotThumbPlan> = {};
  ordered.forEach((item, index) => {
    if (best && index === 0) out[item.slot] = { tier: "best" };
    else {
      const i = best ? index - 1 : index;
      out[item.slot] = { tier: "standard", model: standard[Math.min(i, standard.length - 1)]! };
    }
  });
  return out;
}

/** The standard model a slot uses for a plain Generate / Regenerate (a best slot regenerates on Grok). */
export function standardModelForSlot(plan: SlotThumbPlan | undefined): StandardImageModelId {
  return plan?.tier === "standard" ? plan.model : "grok";
}

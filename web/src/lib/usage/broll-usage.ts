import { BROLL_EXTRA_PACK_SIZE } from "../constants.ts";

type GenerationUsageRow = {
  includedQuota: number;
  used: number;
  extraPacksPurchased: number;
};

export function remainingGens(usage: GenerationUsageRow) {
  const extra = usage.extraPacksPurchased * BROLL_EXTRA_PACK_SIZE;
  return usage.includedQuota + extra - usage.used;
}

export function billingSnapshot(usage: GenerationUsageRow) {
  const extraGens = usage.extraPacksPurchased * BROLL_EXTRA_PACK_SIZE;
  return {
    includedQuota: usage.includedQuota,
    used: usage.used,
    extraPacksPurchased: usage.extraPacksPurchased,
    extraGens,
    remaining: remainingGens(usage),
    packSize: BROLL_EXTRA_PACK_SIZE,
  };
}

export type BillingSnapshot = ReturnType<typeof billingSnapshot>;

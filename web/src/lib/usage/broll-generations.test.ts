import assert from "node:assert/strict";
import test from "node:test";
import { BROLL_EXTRA_PACK_SIZE, BROLL_INCLUDED_GENS, currentPeriod } from "../constants.ts";
import { billingSnapshot, remainingGens } from "./broll-usage.ts";

type UsageRow = {
  id: string;
  channelId: string;
  periodYyyyMm: string;
  includedQuota: number;
  used: number;
  extraPacksPurchased: number;
  createdAt: Date;
  updatedAt: Date;
};

function usage(partial: Partial<UsageRow> & Pick<UsageRow, "used">): UsageRow {
  return {
    id: "usage-1",
    channelId: "channel-1",
    periodYyyyMm: currentPeriod(),
    includedQuota: BROLL_INCLUDED_GENS,
    used: partial.used,
    extraPacksPurchased: partial.extraPacksPurchased ?? 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

test("remainingGens subtracts used count from included quota", () => {
  assert.equal(remainingGens(usage({ used: 0 })), BROLL_INCLUDED_GENS);
  assert.equal(remainingGens(usage({ used: BROLL_INCLUDED_GENS })), 0);
});

test("remainingGens adds extra pack generations", () => {
  const row = usage({ used: BROLL_INCLUDED_GENS, extraPacksPurchased: 2 });
  assert.equal(remainingGens(row), 2 * BROLL_EXTRA_PACK_SIZE);
});

test("remainingGens can go negative when over quota (caller must guard)", () => {
  assert.equal(remainingGens(usage({ used: BROLL_INCLUDED_GENS + 3 })), -3);
});

test("billingSnapshot exposes remaining and pack size for UI", () => {
  const snapshot = billingSnapshot(usage({ used: 2, extraPacksPurchased: 1 }));
  assert.equal(snapshot.includedQuota, BROLL_INCLUDED_GENS);
  assert.equal(snapshot.used, 2);
  assert.equal(snapshot.extraPacksPurchased, 1);
  assert.equal(snapshot.extraGens, BROLL_EXTRA_PACK_SIZE);
  assert.equal(snapshot.packSize, BROLL_EXTRA_PACK_SIZE);
  assert.equal(snapshot.remaining, BROLL_INCLUDED_GENS + BROLL_EXTRA_PACK_SIZE - 2);
});

test("currentPeriod uses UTC yyyy-mm", () => {
  assert.equal(currentPeriod(new Date("2026-03-15T12:00:00Z")), "2026-03");
  assert.equal(currentPeriod(new Date("2026-12-01T00:00:00Z")), "2026-12");
});

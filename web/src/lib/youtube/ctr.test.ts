import assert from "node:assert/strict";
import test from "node:test";
import { formatStoredCtr, impressionWeightedCtr } from "./ctr.ts";

test("impressionWeightedCtr always returns percent, even when sources mix ratio and percent rows", () => {
  const mixed = impressionWeightedCtr([
    { impressions: 1000, impressionsCtr: 4 },
    { impressions: 1000, impressionsCtr: 0.04 },
  ]);
  assert.equal(mixed, 4);
  assert.equal(formatStoredCtr(mixed), "4.0%");
});

test("impressionWeightedCtr does not treat ratio-only search rows as 0.0x vs percent browse", () => {
  const search = impressionWeightedCtr([{ impressions: 2000, impressionsCtr: 0.039 }]);
  const browse = impressionWeightedCtr([{ impressions: 2000, impressionsCtr: 3.9 }]);
  assert.ok(search != null && browse != null);
  assert.ok(Math.abs(search! - browse!) < 0.2);
});

test("formatStoredCtr treats sub-1 values as percent, not ratios", () => {
  assert.equal(formatStoredCtr(0.53), "0.5%");
  assert.equal(formatStoredCtr(7.67), "7.7%");
  assert.equal(formatStoredCtr(0.04), null);
});

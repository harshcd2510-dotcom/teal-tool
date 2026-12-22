import assert from "node:assert/strict";
import test from "node:test";
import { holdMediansByFormat } from "./hold.ts";

test("mixed Shorts and long-form hold has no combined median", () => {
  const mixed = holdMediansByFormat([
    { catalogKind: "short", avgViewPercentage: 90 },
    { catalogKind: "short", avgViewPercentage: 40 },
    { catalogKind: "regular", avgViewPercentage: 2 },
  ]);
  assert.equal(mixed.mixed, true);
  assert.equal(mixed.holdMedian, null);
  assert.equal(mixed.holdNShort, 2);
  assert.equal(mixed.holdNRegular, 1);
  assert.equal(mixed.holdMedianShort, 65);
  assert.equal(mixed.holdMedianRegular, 2);
});

test("single-format hold may use a combined median", () => {
  const shorts = holdMediansByFormat([
    { catalogKind: "short", avgViewPercentage: 80 },
    { catalogKind: "short", avgViewPercentage: 90 },
  ]);
  assert.equal(shorts.mixed, false);
  assert.equal(shorts.holdMedian, 85);
  assert.equal(shorts.holdMedianShort, 85);
  assert.equal(shorts.holdMedianRegular, null);
});

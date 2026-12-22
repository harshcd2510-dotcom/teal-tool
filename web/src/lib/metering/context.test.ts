import assert from "node:assert/strict";
import test from "node:test";
import { currentMeterUserId, runMetered, runUnmetered } from "./context.ts";

test("meter context follows async work and ends with it", async () => {
  assert.equal(currentMeterUserId(), null);
  const seen = await runMetered("user-1", async () => {
    await new Promise((r) => setTimeout(r, 5));
    return currentMeterUserId();
  });
  assert.equal(seen, "user-1");
  assert.equal(currentMeterUserId(), null);
});

test("nested runMetered uses the inner creator", async () => {
  const inner = await runMetered("outer", () => runMetered("inner", async () => currentMeterUserId()));
  assert.equal(inner, "inner");
});

test("runUnmetered drops the creator for its own work only (Best mode spend)", async () => {
  const seen = await runMetered("user-1", async () => {
    const inside = await runUnmetered(async () => currentMeterUserId());
    return { inside, after: currentMeterUserId() };
  });
  assert.deepEqual(seen, { inside: null, after: "user-1" });
});

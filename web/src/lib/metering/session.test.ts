import assert from "node:assert/strict";
import test from "node:test";
import { importWithAuthMock, setMockSessionUser } from "@/test/mock-auth";
import { currentMeterUserId } from "./context.ts";

const { meteredAction } = await importWithAuthMock<typeof import("./session.ts")>("@/lib/metering/session");

test("meteredAction runs the action as the signed-in creator", async () => {
  setMockSessionUser({ id: "creator-1" });
  assert.equal(await meteredAction(async () => currentMeterUserId()), "creator-1");
});

test("meteredAction runs signed-out work unmetered", async () => {
  setMockSessionUser(null);
  assert.equal(await meteredAction(async () => currentMeterUserId()), null);
});

test("meteredAction refuses signed-in creators without a plan when the paywall is on", async () => {
  const { NoPlanError } = await import("./errors.ts");
  const saved = process.env.TEAL_DEFAULT_PLAN;
  process.env.TEAL_DEFAULT_PLAN = "none";
  try {
    setMockSessionUser({ id: "creator-without-plan" });
    await assert.rejects(meteredAction(async () => "ran"), NoPlanError);
  } finally {
    if (saved === undefined) delete process.env.TEAL_DEFAULT_PLAN;
    else process.env.TEAL_DEFAULT_PLAN = saved;
  }
});

test("meteredAction returns the caller's no-plan fallback instead of throwing", async () => {
  const saved = process.env.TEAL_DEFAULT_PLAN;
  process.env.TEAL_DEFAULT_PLAN = "none";
  try {
    setMockSessionUser({ id: "creator-without-plan" });
    const out = await meteredAction(async () => "ran", (message) => `fallback: ${message}`);
    assert.equal(out, "fallback: AI features are turned off on this install (TEAL_DEFAULT_PLAN=none).");
  } finally {
    if (saved === undefined) delete process.env.TEAL_DEFAULT_PLAN;
    else process.env.TEAL_DEFAULT_PLAN = saved;
  }
});

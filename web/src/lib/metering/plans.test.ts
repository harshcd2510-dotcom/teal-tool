import assert from "node:assert/strict";
import test from "node:test";
import { LLM_TASKS } from "../llm/types.ts";
import { LlmBudgetError } from "../llm/types.ts";
import { UsageLimitError } from "./errors.ts";
import {
  CLIP_CAP_SHARE,
  clipCapCredits,
  dayKey,
  isPlanId,
  nextPeriodStart,
  nextUtcMidnight,
  PLANS,
  sectionForTask,
  USAGE_SECTIONS,
  usdToMicros,
} from "./plans.ts";

test("plan table matches the ADR", () => {
  assert.deepEqual(PLANS.starter, { monthlyMicros: 3_000_000, dailyMicros: 300_000, credits: 50 });
  assert.deepEqual(PLANS.pro, { monthlyMicros: 9_000_000, dailyMicros: 900_000, credits: 300 });
  assert.deepEqual(PLANS.premium, { monthlyMicros: 18_000_000, dailyMicros: 1_800_000, credits: 1000 });
  assert.equal(CLIP_CAP_SHARE, 0.7);
});

test("isPlanId only accepts known plans", () => {
  assert.equal(isPlanId("pro"), true);
  assert.equal(isPlanId("Pro"), false);
  assert.equal(isPlanId(null), false);
  assert.equal(isPlanId("enterprise"), false);
});

test("usdToMicros rounds up and never goes negative", () => {
  assert.equal(usdToMicros(0.0000001), 1);
  assert.equal(usdToMicros(0.05), 50_000);
  assert.equal(usdToMicros(-1), 0);
});

test("UTC day, next midnight and next period", () => {
  const late = new Date("2026-09-30T23:59:59Z");
  assert.equal(dayKey(late), "2026-09-30");
  assert.equal(nextUtcMidnight(late).toISOString(), "2026-10-01T00:00:00.000Z");
  assert.equal(nextPeriodStart(new Date("2026-12-15T10:00:00Z")).toISOString(), "2027-01-01T00:00:00.000Z");
});

test("every LLM task maps to a Usage section", () => {
  const ids = new Set(USAGE_SECTIONS.map((s) => s.id));
  for (const task of LLM_TASKS) assert.ok(ids.has(sectionForTask(task)), task);
});

test("UsageLimitError is a budget error with creator copy", () => {
  const day = new UsageLimitError("day", new Date("2026-10-01T00:00:00Z"));
  assert.ok(day instanceof LlmBudgetError);
  assert.equal(day.message, "You've used today's usage. It resets at midnight UTC.");
  const month = new UsageLimitError("month", new Date("2026-11-01T00:00:00Z"));
  assert.equal(month.message, "You've used this month's usage. It resets on Nov 1.");
});

test("usdToMicros ignores float noise on exact micro amounts", () => {
  assert.equal(usdToMicros(0.000123), 123);
  assert.equal(usdToMicros(0.000492), 492);
  assert.equal(usdToMicros(0.0001231), 124);
});

test("clip cap is 70% of granted credits, rounded down, without float error", () => {
  assert.equal(clipCapCredits(90), 63);
  assert.equal(clipCapCredits(1000), 700);
  assert.equal(clipCapCredits(51), 35);
});

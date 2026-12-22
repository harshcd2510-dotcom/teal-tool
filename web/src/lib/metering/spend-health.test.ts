import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SPEND_HEALTH_DAYS,
  formatErrorPct,
  formatSpendHealthTable,
  formatUsd,
  parseDaysArg,
  rollupSpendHealth,
  type SpendEventInput,
} from "./spend-health.ts";

function ev(row: SpendEventInput): SpendEventInput {
  return row;
}

test("mix of statuses: counts, error %, and USD sums per provider/model/task", () => {
  const rows = rollupSpendHealth([
    ev({ provider: "deepseek", model: "flash", task: "script", status: "ok", estimatedMicros: 1_000_000, actualMicros: 800_000 }),
    ev({ provider: "deepseek", model: "flash", task: "script", status: "error", estimatedMicros: 1_000_000, actualMicros: 200_000 }),
    ev({ provider: "deepseek", model: "flash", task: "script", status: "blocked", estimatedMicros: 500_000, actualMicros: null }),
    ev({ provider: "deepseek", model: "flash", task: "script", status: "reserved", estimatedMicros: 300_000, actualMicros: null }),
    ev({ provider: "openai", model: "gpt", task: "package", status: "ok", estimatedMicros: 2_000_000, actualMicros: null }),
    ev({ provider: "openai", model: "gpt", task: "package", status: "blocked", estimatedMicros: 100_000, actualMicros: null }),
  ]);
  assert.deepEqual(rows, [
    {
      provider: "deepseek",
      model: "flash",
      task: "script",
      calls: 4,
      ok: 1,
      error: 1,
      blocked: 1,
      reserved: 1,
      errorPct: 50.0,
      actualMicros: 1_000_000,
      estimatedMicros: 2_800_000,
    },
    {
      provider: "openai",
      model: "gpt",
      task: "package",
      calls: 2,
      ok: 1,
      error: 0,
      blocked: 1,
      reserved: 0,
      errorPct: 0.0,
      actualMicros: 0,
      estimatedMicros: 2_100_000,
    },
  ]);
  assert.equal(formatUsd(1_000_000), "1.0000");
  assert.equal(formatUsd(2_800_000), "2.8000");
  assert.equal(formatErrorPct(50), "50.0");
  assert.equal(formatErrorPct(0), "0.0");
});

test("zero-division: only blocked/reserved yields – not 0.0", () => {
  const rows = rollupSpendHealth([
    ev({ provider: "replicate", model: "flux", task: "thumbnail", status: "blocked", estimatedMicros: 40_000, actualMicros: null }),
    ev({ provider: "replicate", model: "flux", task: "thumbnail", status: "reserved", estimatedMicros: 40_000, actualMicros: null }),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ok, 0);
  assert.equal(rows[0].error, 0);
  assert.equal(rows[0].errorPct, null);
  assert.equal(formatErrorPct(rows[0].errorPct), "–");
});

test("actualMicros null is treated as 0 and does not NaN the USD sum", () => {
  const rows = rollupSpendHealth([
    ev({ provider: "deepseek", model: "flash", task: "script", status: "ok", estimatedMicros: 1_500_000, actualMicros: null }),
    ev({ provider: "deepseek", model: "flash", task: "script", status: "ok", estimatedMicros: 500_000, actualMicros: 250_000 }),
  ]);
  assert.equal(rows[0].actualMicros, 250_000);
  assert.equal(formatUsd(rows[0].actualMicros), "0.2500");
  assert.equal(Number.isNaN(rows[0].actualMicros), false);
});

test("sort is error % descending, then calls descending", () => {
  const rows = rollupSpendHealth([
    ev({ provider: "a", model: "m", task: "script", status: "ok", estimatedMicros: 1, actualMicros: 1 }),
    ev({ provider: "b", model: "m", task: "script", status: "error", estimatedMicros: 1, actualMicros: 1 }),
    ev({ provider: "b", model: "m", task: "script", status: "ok", estimatedMicros: 1, actualMicros: 1 }),
    ev({ provider: "c", model: "m", task: "script", status: "error", estimatedMicros: 1, actualMicros: 1 }),
    ev({ provider: "c", model: "m", task: "script", status: "ok", estimatedMicros: 1, actualMicros: 1 }),
    ev({ provider: "c", model: "m", task: "script", status: "ok", estimatedMicros: 1, actualMicros: 1 }),
    ev({ provider: "d", model: "m", task: "script", status: "blocked", estimatedMicros: 1, actualMicros: null }),
  ]);
  assert.deepEqual(
    rows.map((r) => [r.provider, r.errorPct, r.calls]),
    [
      ["b", 50.0, 2],
      ["c", 33.3, 3],
      ["a", 0.0, 1],
      ["d", null, 1],
    ],
  );
});

test("parseDaysArg defaults to 7 and rejects non-positive or non-integer", () => {
  assert.equal(parseDaysArg([]), DEFAULT_SPEND_HEALTH_DAYS);
  assert.equal(parseDaysArg(["--days", "7"]), 7);
  assert.equal(parseDaysArg(["--days", "30"]), 30);
  assert.throws(() => parseDaysArg(["--days"]), /--days/);
  assert.throws(() => parseDaysArg(["--days", "0"]), /--days/);
  assert.throws(() => parseDaysArg(["--days", "-3"]), /--days/);
  assert.throws(() => parseDaysArg(["--days", "1.5"]), /--days/);
  assert.throws(() => parseDaysArg(["--days", "foo"]), /--days/);
});

test("table printer shows 1-decimal error %, 4-decimal USD, and never note or user_id", () => {
  const text = formatSpendHealthTable([
    {
      provider: "deepseek",
      model: "flash",
      task: "script",
      calls: 4,
      ok: 1,
      error: 1,
      blocked: 1,
      reserved: 1,
      errorPct: 50.0,
      actualMicros: 1_000_000,
      estimatedMicros: 2_800_000,
    },
    {
      provider: "replicate",
      model: "flux",
      task: "thumbnail",
      calls: 2,
      ok: 0,
      error: 0,
      blocked: 1,
      reserved: 1,
      errorPct: null,
      actualMicros: 0,
      estimatedMicros: 80_000,
    },
  ]);
  assert.match(text, /^provider\s+model\s+task\s+calls\s+ok\s+error\s+blocked\s+reserved\s+error %\s+actual USD\s+estimated USD$/m);
  assert.match(text, /deepseek\s+flash\s+script\s+4\s+1\s+1\s+1\s+1\s+50\.0\s+1\.0000\s+2\.8000/);
  assert.match(text, /replicate\s+flux\s+thumbnail\s+2\s+0\s+0\s+1\s+1\s+–\s+0\.0000\s+0\.0800/);
  assert.equal(text.includes("user_id"), false);
  assert.equal(text.includes("note"), false);
  assert.equal(text.includes("creator text"), false);
});

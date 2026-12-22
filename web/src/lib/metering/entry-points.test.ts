import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");

const ENTRY_POINTS = [
  "../../app/actions.ts",
  "../../app/analytics/doctor-actions.ts",
  "../../app/identity/avatar-actions.ts",
  "../../app/library/actions.ts",
  "../../app/rescue/actions.ts",
  "../../app/tools/actions.ts",
  "../../app/videos/actions.ts",
  "../../app/videos/ask-actions.ts",
  "../../app/videos/script-actions.ts",
  "../../app/api/videos/route.ts",
  "../../app/api/videos/[id]/film/route.ts",
  "../../inngest/functions/produce.ts",
];

test("every creator entry point that can reach a model runs inside runMetered", () => {
  for (const file of ENTRY_POINTS) {
    assert.match(read(file), /runMetered\(|meteredAction\(/, file);
  }
});

const HEAVY_JOBS = [
  "../../app/actions.ts",
  "../../app/library/actions.ts",
  "../../app/rescue/actions.ts",
  "../../app/tools/actions.ts",
  "../../app/api/videos/route.ts",
  "../../app/api/videos/[id]/progress/route.ts",
];

test("Produce, Rescue and tool runs check the usage pool before starting", () => {
  for (const file of HEAVY_JOBS) {
    assert.match(read(file), /produceBlockedMessage\(/, file);
  }
});

test("every meteredAction call has a friendly no-plan fallback (never an error page)", () => {
  for (const file of ENTRY_POINTS.filter((f) => !f.includes("inngest"))) {
    const src = read(file);
    const calls = [...src.matchAll(/meteredAction\(\(\) => \w+\(\.\.\.args\)(\s*,\s*[^;]+)?\);/g)];
    assert.ok(calls.length > 0, file);
    for (const call of calls) assert.ok(call[1], `${file}: ${call[0]}`);
  }
});

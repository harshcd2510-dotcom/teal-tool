import assert from "node:assert/strict";
import test from "node:test";
import { filterIntelligenceForTask, formatIntelligenceForEngine } from "../../intelligence/assemble.ts";
import { fixtureMemoryOnChess } from "./fixtures.ts";

test("package intelligence drops content-hold lessons that bait title folklore", () => {
  const ctx = fixtureMemoryOnChess("quality");
  assert.ok(ctx.intelligence);
  const raw = formatIntelligenceForEngine(ctx.intelligence);
  assert.ok(/Hold 91%/.test(raw));
  const packaged = formatIntelligenceForEngine(filterIntelligenceForTask(ctx.intelligence, "package"));
  assert.equal(/Hold 91%/.test(packaged), false);
  assert.equal(/Median hold/.test(packaged), false);
  assert.ok(/browse CTR/.test(packaged));
  const scripted = formatIntelligenceForEngine(filterIntelligenceForTask(ctx.intelligence, "script"));
  assert.ok(/Hold 91%/.test(scripted));
});

import assert from "node:assert/strict";
import test from "node:test";
import { estimateSpokenSeconds, formatStartLabel, recalculateScriptPacing } from "./script-pacing.ts";

function words(n: number): string {
  return Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
}

test("hook never drops below 15s; body uses ~150 wpm", () => {
  assert.equal(estimateSpokenSeconds("short hook", { isHook: true }), 15);
  assert.equal(estimateSpokenSeconds(words(200)), 80);
});

test("rewriting a section from 50 to 200 words updates estS and shifts later startLabels", () => {
  const before = recalculateScriptPacing([
    {
      idx: 0,
      title: "Hook",
      startLabel: "00:00",
      estS: 20,
      talkingPoints: "open",
      fullScript: words(50),
      visualCue: "A-roll",
    },
    {
      idx: 1,
      title: "Walkthrough",
      startLabel: "00:20",
      estS: 40,
      talkingPoints: "body",
      fullScript: words(100),
      visualCue: "screen",
    },
  ]);
  assert.equal(before[0]?.startLabel, "00:00");
  assert.equal(before[1]?.startLabel, formatStartLabel(before[0]!.estS));

  const after = recalculateScriptPacing([
    { ...before[0]!, fullScript: words(50) },
    { ...before[1]!, fullScript: words(200) },
  ]);
  assert.ok((after[1]?.estS ?? 0) > (before[1]?.estS ?? 0));
  assert.equal(after[0]?.estS, before[0]?.estS);
  assert.equal(after[1]?.startLabel, formatStartLabel(after[0]!.estS));
});

test("locked later section keeps its prose while startLabel still moves", () => {
  const paced = recalculateScriptPacing([
    {
      idx: 0,
      title: "Hook",
      startLabel: "00:00",
      estS: 15,
      talkingPoints: "open",
      fullScript: words(150),
      visualCue: "A-roll",
    },
    {
      idx: 1,
      title: "Locked body",
      startLabel: "00:15",
      estS: 20,
      talkingPoints: "do not rewrite",
      fullScript: "Keep this exact locked sentence.",
      visualCue: "A-roll",
      locked: true,
    },
  ]);
  assert.equal(paced[1]?.fullScript, "Keep this exact locked sentence.");
  assert.equal(paced[1]?.startLabel, formatStartLabel(paced[0]!.estS));
});

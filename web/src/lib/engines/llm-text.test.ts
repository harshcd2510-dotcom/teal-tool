import assert from "node:assert/strict";
import test from "node:test";
import { joinLlmText } from "./llm-text.ts";

test("joinLlmText turns bullet arrays into one talking-points string", () => {
  assert.equal(joinLlmText(["Name the blunder.", "Show the fix."]), "Name the blunder. Show the fix.");
  assert.equal(joinLlmText("Already a sentence."), "Already a sentence.");
  assert.equal(joinLlmText(null), "");
});

test("joinLlmText never turns object-shaped model output into [object Object]", () => {
  assert.equal(joinLlmText({ point: "Name the blunder." }), "");
  assert.equal(joinLlmText([{ point: "Name the blunder." }, "Show the fix."]), "Show the fix.");
});

test("sectionDraftSchema rejects an object visualCue instead of storing [object Object]", async () => {
  const { sectionDraftSchema } = await import("./schema.ts");
  const parsed = sectionDraftSchema.safeParse({
    idx: 0,
    startLabel: "00:00",
    estS: 25,
    title: "Open on the result",
    talkingPoints: "Open on the finished take.",
    fullScript: "Here is the finished take before any preamble.",
    visualCue: { shot: "A-roll close-up" },
  });
  assert.equal(parsed.success, false);
});

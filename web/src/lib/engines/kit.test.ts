import assert from "node:assert/strict";
import test from "node:test";
import { copiesScript } from "./kit.ts";
import { shortThumbText } from "./thumbnail.ts";
import { publishDescription, replaceChaptersBlock } from "../videos/publish.ts";

const sections = [
  { startLabel: "00:00", title: "Hook", talkingPoints: "Open on the result", fullScript: "Don't explain chess before you show it here is the finished take you will see the result first and then the method" },
  { startLabel: "00:30", title: "Tactics before openings", talkingPoints: "Why tactics", fullScript: "Most people study openings too deep before tactics are automatic and that is why they stall at twelve hundred" },
  { startLabel: "02:10", title: "One opening per colour", talkingPoints: "Keep it small", fullScript: "Pick one opening for white and one defence for black and play them for a month" },
];

test("Kit description that pastes the script is rejected", () => {
  assert.equal(copiesScript("Learn chess fast.\n\nMost people study openings too deep before tactics are automatic and that is why they stall.", sections), true);
  assert.equal(copiesScript("A 30-day chess plan for busy adults: tactics first, one opening per colour, slow games.", sections), false);
});

test("Template description never pastes the hook script", () => {
  const text = publishDescription({ title: "Chess in 30 days", topic: "chess in 30 days", sections, summary: "A 30-day chess plan for busy adults." });
  assert.ok(text.startsWith("A 30-day chess plan for busy adults."));
  assert.doesNotMatch(text, /finished take/);
  assert.match(text, /In this video:\n• Tactics before openings/);
  assert.match(text, /Chapters\n00:00 Hook/);
});

test("Script edits refresh chapters inside a written description and keep its words", () => {
  const next = replaceChaptersBlock("Great intro.\n\nChapters\n00:00 Hook\n00:30 Old\n\nSources\nhttps://a.com", "00:00 Hook\n00:45 New");
  assert.equal(next, "Great intro.\n\nChapters\n00:00 Hook\n00:45 New\n\nSources\nhttps://a.com");
  assert.equal(replaceChaptersBlock("Just words.", "00:00 Hook"), "Just words.\n\nChapters\n00:00 Hook");
});

test("Template thumbnail text is a few words, not the title", () => {
  assert.equal(shortThumbText("Chess in 30 days: the plan that worked"), "Chess 30 days");
  assert.equal(shortThumbText("How Why the French Defense isn't boring actually works"), "French Defense boring");
  assert.ok(shortThumbText("A very long title without any separator at all").split(" ").length <= 3);
});

test("a fact the script and the Research both quote is not copied script; the copied run is named", async () => {
  const { copiedScriptRun } = await import("./kit.ts");
  const script = [{ startLabel: "00:00", title: "Hook", talkingPoints: "x", fullScript: "Bhai sun, 63 percent new gym members stop coming before their third month and that is normal" }];
  const description = "Did you know 63 percent new gym members stop coming before their third month and that is normal? Here is the plan.";
  assert.match(copiedScriptRun(description, script) ?? "", /gym members stop coming/);
  assert.equal(copiedScriptRun(description, script, "Facts: 63 percent new gym members stop coming before their third month and that is normal (Source)"), null);
});

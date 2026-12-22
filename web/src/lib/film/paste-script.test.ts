import assert from "node:assert/strict";
import test from "node:test";
import { parsePastedScript } from "./paste-script.ts";

test("empty text gives no parts", () => {
  assert.deepEqual(parsePastedScript("   \n\n "), []);
});

test("paragraphs become parts with running start times", () => {
  const words = Array.from({ length: 150 }, () => "word").join(" ");
  const parts = parsePastedScript(`${words}\n\nShort close.`);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].title, "Part 1");
  assert.equal(parts[0].estS, 60);
  assert.equal(parts[1].startLabel, "1:00");
  assert.equal(parts[1].fullScript, "Short close.");
});

test("headings name parts and keep text before the first heading", () => {
  const parts = parsePastedScript("Hi there.\n# Hook\nLine one.\n\nLine two.\n## Outro\nBye.");
  assert.deepEqual(
    parts.map((part) => part.title),
    ["Intro", "Hook", "Outro"],
  );
  assert.equal(parts[1].fullScript, "Line one.\n\nLine two.");
});

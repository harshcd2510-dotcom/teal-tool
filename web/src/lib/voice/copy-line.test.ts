import assert from "node:assert/strict";
import test from "node:test";
import { copyVoiceLine } from "./prompt-block.ts";

const stats = { devanagariShare: 2, romanHindiShare: 18 } as never;

test("written copy gets the creator's language and tone", () => {
  const line = copyVoiceLine({ language: "Hinglish", stats, tone: "Warm, teasing." });
  assert.match(line, /^CREATOR LANGUAGE:/);
  assert.match(line, /Language: Hinglish\. Write Hindi words in Roman letters/);
  assert.match(line, /Their tone: Warm, teasing\./);
});

test("no language, no copy line", () => {
  assert.equal(copyVoiceLine({ language: " ", stats, tone: "Calm" }), "");
});

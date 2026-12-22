import assert from "node:assert/strict";
import test from "node:test";
import { groundResearchEdit } from "./ask-rewrite.ts";

const pack = {
  sources: [{ label: "WHO fact sheet", url: "https://who.int/sheet" }],
  usefulMaterial: [{ type: "Fact" as const, content: "Existing", source: "Your file · notes.pdf" }],
};

test("research edits keep only items grounded in a source the video already holds", () => {
  const out = groundResearchEdit(
    [
      { type: "Stat", content: "42% of adults sleep badly", source: "WHO fact sheet" },
      { type: "Stat", content: "61% of creators burn out", source: "Harvard study 2025" },
      { type: "Quote", content: "Sleep is the base", source: "Teal’s background knowledge" },
      { type: "Fact", content: "Sleep pressure builds through the day", source: "Teal's background knowledge" },
      { type: "Fact", content: "From the creator's file", source: "your file · notes.pdf" },
      { type: "Fact", content: "Recorded in 2019", source: "general knowledge" },
    ],
    pack,
  );
  assert.deepEqual(out, [
    { type: "Stat", content: "42% of adults sleep badly", source: "WHO fact sheet", url: "https://who.int/sheet" },
    { type: "Fact", content: "Sleep pressure builds through the day", source: "Teal’s background knowledge" },
    { type: "Fact", content: "From the creator's file", source: "Your file · notes.pdf" },
  ]);
});

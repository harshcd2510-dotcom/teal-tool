import assert from "node:assert/strict";
import test from "node:test";
import {
  encodedStyleReferences,
  formatStyleReferencesNote,
  mergeStyleReferences,
  parseStyleReferences,
  removeStyleReference,
  STYLE_REFERENCES_KEY,
  youtubeThumbUrl,
} from "./style-references.ts";

const sample = {
  youtubeId: "c4PinThumb1",
  title: "Proof-first endgame",
  thumbUrl: "https://i.ytimg.com/vi/c4PinThumb1/hqdefault.jpg",
  url: "https://www.youtube.com/watch?v=c4PinThumb1",
  source: "library_pin" as const,
  itemId: "item-1",
};

test("style references parse encoded JSON lines and skip bad ids", () => {
  const encoded = encodedStyleReferences([sample]);
  assert.deepEqual(parseStyleReferences(encoded), [sample]);
  assert.deepEqual(parseStyleReferences(JSON.stringify([sample])), [sample]);
  assert.equal(parseStyleReferences("not-json").length, 0);
  assert.equal(parseStyleReferences([{ youtubeId: "tooshort" }]).length, 0);
  assert.equal(STYLE_REFERENCES_KEY, "style_references");
});

test("style references merge is idempotent on youtubeId and remove drops one", () => {
  const second = { ...sample, youtubeId: "c4DscThumb1", title: "Other", itemId: null, source: "library_discovered" as const };
  const merged = mergeStyleReferences([sample], { ...sample, title: "Updated title" });
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.title, "Updated title");
  const both = mergeStyleReferences(merged, second);
  assert.equal(both.length, 2);
  assert.equal(removeStyleReference(both, "c4PinThumb1").length, 1);
  assert.match(formatStyleReferencesNote(both), /Thumbnail Style Reference youtube:c4PinThumb1/);
  assert.equal(youtubeThumbUrl("c4PinThumb1"), sample.thumbUrl);
});

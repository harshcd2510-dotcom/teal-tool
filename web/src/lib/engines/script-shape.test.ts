import assert from "node:assert/strict";
import test from "node:test";
import { scriptShapeFor } from "./script-shape.ts";

test("Shorts (~60s / 100–150 words) stay at 1–2 sections", () => {
  const s100 = scriptShapeFor({ format: "short", targetWordCount: 100, targetLengthKey: "s100" });
  assert.equal(s100.sectionCount <= 2, true);
  assert.equal(s100.density, "short");
  const s150 = scriptShapeFor({ format: "short", targetWordCount: 150, targetLengthKey: "s150" });
  assert.ok(s150.sectionCount >= 1 && s150.sectionCount <= 2);
});

test("Deep (~18 min / 3000 words) uses 6–8 sections", () => {
  const deep = scriptShapeFor({ format: "long", targetWordCount: 3000, targetLengthKey: "l3000" });
  assert.ok(deep.sectionCount >= 6 && deep.sectionCount <= 8);
  assert.equal(deep.density, "feature");
});

test("unspecified auto keeps the four-section standard shape", () => {
  const auto = scriptShapeFor({ format: "auto", targetWordCount: null, targetLengthKey: "auto" });
  assert.equal(auto.sectionCount, 4);
});

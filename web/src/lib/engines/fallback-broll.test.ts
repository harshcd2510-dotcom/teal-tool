import assert from "node:assert/strict";
import test from "node:test";
import { boundBrollToSections } from "./broll-bound.ts";
import { scriptShapeFor } from "./script-shape.ts";

test("fallback B-roll stays inside short-form section count", () => {
  const seed = [
    { sectionIdx: 0, title: "a" },
    { sectionIdx: 1, title: "b" },
    { sectionIdx: 2, title: "c" },
  ];
  const one = boundBrollToSections(seed, scriptShapeFor({ format: "short", targetWordCount: 100 }).sectionCount);
  assert.deepEqual(
    one.map((item) => item.sectionIdx),
    [0],
  );
  const two = boundBrollToSections(seed, scriptShapeFor({ format: "short", targetWordCount: 200 }).sectionCount);
  assert.deepEqual(
    two.map((item) => item.sectionIdx),
    [0, 1],
  );
});

test("out-of-range sectionIdx moments are dropped", () => {
  const bounded = boundBrollToSections(
    [
      { sectionIdx: 0 },
      { sectionIdx: 2 },
      { sectionIdx: -1 },
    ],
    2,
  );
  assert.deepEqual(
    bounded.map((item) => item.sectionIdx),
    [0],
  );
});

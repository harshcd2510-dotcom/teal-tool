import assert from "node:assert/strict";
import test from "node:test";
import { parseLengthKey, parseMemoryOn, lengthPreset } from "./production-package.ts";

test("parseLengthKey falls back to auto for unknown keys", () => {
  assert.equal(parseLengthKey(undefined), "auto");
  assert.equal(parseLengthKey(null), "auto");
  assert.equal(parseLengthKey("not-a-preset"), "auto");
  assert.equal(parseLengthKey("l1500"), "l1500");
});

test("lengthPreset returns auto row for unknown keys at call site", () => {
  const preset = lengthPreset(parseLengthKey("garbage"));
  assert.equal(preset.key, "auto");
  assert.equal(preset.words, null);
});

test("parseMemoryOn treats off/false/0 as disabled", () => {
  assert.equal(parseMemoryOn(false), false);
  assert.equal(parseMemoryOn("false"), false);
  assert.equal(parseMemoryOn("off"), false);
  assert.equal(parseMemoryOn("0"), false);
});

test("parseMemoryOn defaults to on for missing or affirmative values", () => {
  assert.equal(parseMemoryOn(undefined), true);
  assert.equal(parseMemoryOn(true), true);
  assert.equal(parseMemoryOn("on"), true);
  assert.equal(parseMemoryOn("true"), true);
  assert.equal(parseMemoryOn("1"), true);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  COMPOSER_HELP,
  HELP_AFTER,
  HELP_LEDE,
  HELP_PLACES,
  HELP_WORDS,
  HOW_IT_WORKS,
  IDENTITY_PART_HELP,
  LIBRARY_START,
  MENU_HINTS,
  NAV_HELP,
  STAGE_HELP,
  STAGE_ORDER,
  VIDEO_INTRO,
  WORKSPACE_HELP,
} from "./copy.ts";
import { isTipId, parseTipsSeen, showHomeHowItWorks } from "./tips.ts";

const tips = [
  ...Object.values(STAGE_HELP).map((stage) => stage.tip),
  ...Object.values(NAV_HELP),
  ...Object.values(COMPOSER_HELP),
  ...Object.values(IDENTITY_PART_HELP),
  ...Object.values(WORKSPACE_HELP),
];
const everything = [
  ...tips,
  ...Object.values(MENU_HINTS),
  ...HOW_IT_WORKS.flatMap((step) => [step.title, step.body]),
  VIDEO_INTRO.title,
  VIDEO_INTRO.body,
  LIBRARY_START.title,
  LIBRARY_START.body,
  HELP_LEDE,
  HELP_AFTER,
  ...HELP_PLACES.map((row) => row.body),
  ...HELP_WORDS.map((row) => row.body),
];

test("hover tips read at a glance: one short line each", () => {
  for (const line of tips) {
    assert.ok(line.length <= 90, `too long for a tip (${line.length}): ${line}`);
    assert.ok(/[.!?]$/.test(line), `a tip is a sentence: ${line}`);
  }
});

test("+ menu hints fit under a row label", () => {
  for (const line of Object.values(MENU_HINTS)) assert.ok(line.length <= 30, line);
});

test("first-run tips stay small: three steps, two sentences at most", () => {
  assert.equal(HOW_IT_WORKS.length, 3);
  for (const step of HOW_IT_WORKS) {
    assert.ok(step.title.length <= 20, step.title);
    assert.ok(step.body.length <= 60, step.body);
  }
  assert.ok(VIDEO_INTRO.body.split(/(?<=[.!?])\s/).length <= 2);
  assert.ok(VIDEO_INTRO.body.length <= 150);
});

test("help copy never names models, providers or retired names", () => {
  const banned = /\b(AI|LLM|model|models|tokens?|DeepSeek|OpenRouter|GPT|Claude|Gemini|Replicate|Producer|prompt)\b/i;
  for (const line of everything) assert.doesNotMatch(line, banned, line);
});

test("stage help follows the five steps in order", () => {
  assert.deepEqual(STAGE_ORDER, ["research", "thumbnail", "script", "edit", "kit"]);
  assert.match(COMPOSER_HELP.produce, /Research, Thumbnail, Script, Edit and Kit/);
});

test("tips: only known ids are kept, once", () => {
  assert.deepEqual(parseTipsSeen(["home-how", "home-how", "gone-tip", 4, null]), ["home-how"]);
  assert.deepEqual(parseTipsSeen(null), []);
  assert.equal(isTipId("video-intro"), true);
  assert.equal(isTipId("__proto__"), false);
});

test("Home How it works: signed-out always, signed-in until closed or the first Video", () => {
  assert.equal(showHomeHowItWorks({ signedIn: false, seen: ["home-how"], videoCount: 3 }), true);
  assert.equal(showHomeHowItWorks({ signedIn: true, seen: [], videoCount: 0 }), true);
  assert.equal(showHomeHowItWorks({ signedIn: true, seen: ["home-how"], videoCount: 0 }), false);
  assert.equal(showHomeHowItWorks({ signedIn: true, seen: [], videoCount: 1 }), false);
});

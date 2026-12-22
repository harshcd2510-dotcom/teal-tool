import assert from "node:assert/strict";
import test from "node:test";
import { houseStyleFor, taskWantsHumanVoice, withHouseStyle } from "./house-style.ts";
import { LLM_TASKS, type LlmTask } from "./types.ts";

/** Copied from house-style.ts — the sets are not exported. */
const CHAT_TASKS: readonly LlmTask[] = ["doctor", "identity_guide"];
const PROSE_TASKS: readonly LlmTask[] = [
  "doctor",
  "identity_guide",
  "insight_copy",
  "script",
  "package",
  "ask_rewrite",
  "ask_pack",
  "kit",
  "research",
];
// voice_profile quotes the creator verbatim: no house style, and the humanizer must not touch it.
const EXTRACT_TASKS: readonly LlmTask[] = ["broll", "thumbnail", "ask_classify", "chapters", "motion_prompt", "voice_profile"];

test("every LlmTask is classified as chat, prose-only, or extract in house-style.ts", () => {
  const classified = [...new Set([...CHAT_TASKS, ...PROSE_TASKS, ...EXTRACT_TASKS])];
  assert.deepEqual([...classified].sort(), [...LLM_TASKS].sort());
  for (const task of CHAT_TASKS) {
    assert.ok(PROSE_TASKS.includes(task), `${task} is chat and therefore also prose`);
  }
});

test("chat tasks get mission, reasoning, YouTube playbook, writing, and format blocks", () => {
  for (const task of CHAT_TASKS) {
    const style = houseStyleFor(task);
    assert.match(
      style,
      /WHY YOU EXIST[\s\S]*THINK FIRST[\s\S]*WHAT YOU KNOW ABOUT YOUTUBE[\s\S]*WRITE LIKE A PERSON[\s\S]*FORMAT \(Markdown, read on a phone\)/,
      task,
    );
    assert.match(style, /Teal Tool/);
  }
});

test("prose tasks that are not chat get mission + writing only", () => {
  for (const task of PROSE_TASKS) {
    if (CHAT_TASKS.includes(task)) continue;
    const style = houseStyleFor(task);
    assert.match(style, /WHY YOU EXIST/);
    assert.match(style, /WRITE LIKE A PERSON/);
    assert.doesNotMatch(style, /THINK FIRST/);
    assert.doesNotMatch(style, /WHAT YOU KNOW ABOUT YOUTUBE/);
    assert.doesNotMatch(style, /FORMAT \(Markdown/);
  }
});

test("extraction / classification tasks get no house style", () => {
  for (const task of EXTRACT_TASKS) {
    assert.equal(houseStyleFor(task), "", task);
  }
});

test("taskWantsHumanVoice matches the prose set, not extract tasks", () => {
  for (const task of LLM_TASKS) {
    assert.equal(taskWantsHumanVoice(task), PROSE_TASKS.includes(task), task);
  }
});

test("withHouseStyle prepends chat/prose style and leaves extract system text unchanged", () => {
  const system = "KEEP_THE_ENGINE_RULES";
  const scripted = withHouseStyle("script", system);
  assert.match(scripted, /WRITE LIKE A PERSON/);
  assert.match(scripted, /\n\n---\n\nKEEP_THE_ENGINE_RULES$/);
  assert.doesNotMatch(scripted, /FORMAT \(Markdown/);

  const doctor = withHouseStyle("doctor", system);
  assert.match(doctor, /THINK FIRST/);
  assert.match(doctor, /FORMAT \(Markdown/);
  assert.match(doctor, /\n\n---\n\nKEEP_THE_ENGINE_RULES$/);

  assert.equal(withHouseStyle("ask_classify", system), system);
  assert.equal(withHouseStyle("thumbnail", system), system);
  assert.equal(withHouseStyle("broll", ""), "");
});

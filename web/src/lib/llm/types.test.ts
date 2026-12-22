import assert from "node:assert/strict";
import test from "node:test";
import { isLlmTask, isLlmTier, LLM_TASK_JOB_CLASS, LLM_TASKS, LlmBudgetError, parseLlmTier } from "./types.ts";

test("parseLlmTier defaults unknown values to instant", () => {
  assert.equal(parseLlmTier(undefined), "instant");
  assert.equal(parseLlmTier("instant"), "instant");
  assert.equal(parseLlmTier("quality"), "quality");
  assert.equal(parseLlmTier("garbage"), "instant");
});

test("isLlmTier accepts only instant and quality", () => {
  assert.equal(isLlmTier("instant"), true);
  assert.equal(isLlmTier("quality"), true);
  assert.equal(isLlmTier("fast"), false);
});

test("isLlmTask accepts the job-class ids including F1 expansions", () => {
  assert.equal(isLlmTask("package"), true);
  assert.equal(isLlmTask("doctor"), true);
  assert.equal(isLlmTask("motion_prompt"), true);
  assert.equal(isLlmTask("kit"), true);
  assert.equal(isLlmTask("quality"), false);
  for (const task of LLM_TASKS) {
    assert.equal(isLlmTask(task), true);
    assert.ok(LLM_TASK_JOB_CLASS[task]);
  }
});

test("LlmBudgetError carries remaining and estimated INR for callers", () => {
  const error = new LlmBudgetError("exhausted", 0.5, 2);
  assert.equal(error.name, "LlmBudgetError");
  assert.equal(error.remainingInr, 0.5);
  assert.equal(error.estimatedInr, 2);
});

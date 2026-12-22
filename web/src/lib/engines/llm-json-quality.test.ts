import assert from "node:assert/strict";
import test, { before, mock } from "node:test";
import { z } from "zod";

const answers: unknown[] = [];
const prompts: string[] = [];
let llmJson: typeof import("./schema.ts").llmJson;
let withQualityLog: typeof import("../llm/quality-log.ts").withQualityLog;

before(async () => {
  mock.module("@/lib/llm", {
    namedExports: {
      llmConfigured: () => true,
      completeJson: async (input: { user: string }) => {
        prompts.push(input.user);
        const next = answers.shift();
        if (next instanceof Error) throw next;
        return next;
      },
    },
  });
  ({ llmJson } = await import("./schema.ts"));
  ({ withQualityLog } = await import("../llm/quality-log.ts"));
});

const schema = z.object({ title: z.string() });
const check = (value: { title: string }) => (value.title.length > 10 ? ["title is too long"] : []);
const input = { system: "s", user: "u", schemaName: "demo", task: "package" as const, check };

test("a draft with issues gets one fix-up call with the issues, and the better fix is kept", async () => {
  prompts.length = 0;
  answers.push({ title: "far too long a title" }, { title: "short one" });
  const { value, events } = await withQualityLog(() => llmJson(input, schema));
  assert.deepEqual(value, { title: "short one" });
  assert.match(prompts[1]!, /A quality check found these problems:\n- title is too long/);
  assert.deepEqual(events.map((event) => event.outcome), ["improved"]);
});

test("a fix-up that is not better leaves the first draft, recorded as kept with issues", async () => {
  answers.push({ title: "far too long a title" }, { title: "still far too long" });
  const { value, events } = await withQualityLog(() => llmJson(input, schema));
  assert.deepEqual(value, { title: "far too long a title" });
  assert.equal(events[0]?.outcome, "kept_with_issues");
  assert.deepEqual(events[0]?.issues, ["title is too long"]);
});

test("a clean draft makes one call; no answer is recorded as a template", async () => {
  prompts.length = 0;
  answers.push({ title: "fine" });
  assert.deepEqual(await llmJson(input, schema), { title: "fine" });
  assert.equal(prompts.length, 1);
  answers.push(new Error("LLM request timed out"));
  const { value, events } = await withQualityLog(() => llmJson(input, schema));
  assert.equal(value, null);
  assert.deepEqual(events, [{ task: "package", schemaName: "demo", outcome: "template", issues: ["LLM request timed out"] }]);
});

import assert from "node:assert/strict";
import test, { before, mock } from "node:test";
import { z } from "zod";
import { UsageLimitError } from "@/lib/metering/errors";

let failWith: unknown = null;
let llmJson: typeof import("./schema.ts").llmJson;

before(async () => {
  mock.module("@/lib/llm", {
    namedExports: {
      llmConfigured: () => true,
      completeJson: async () => {
        throw failWith;
      },
    },
  });
  ({ llmJson } = await import("./schema.ts"));
});

const input = { system: "s", user: "u", schemaName: "t", task: "script" as const };

test("a used-up usage pool fails the engine call instead of falling back to a template", async () => {
  failWith = new UsageLimitError("day", new Date("2026-10-02T00:00:00Z"));
  await assert.rejects(() => llmJson(input, z.object({})), (e: unknown) => e instanceof UsageLimitError);
});

test("other model failures still fall back to templates", async () => {
  failWith = new Error("LLM request failed (500)");
  assert.equal(await llmJson(input, z.object({})), null);
});

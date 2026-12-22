import assert from "node:assert/strict";
import test, { before, mock } from "node:test";
import type { PackageDraft } from "./types.ts";

const answers: unknown[] = [];
const prompts: string[] = [];
let retitleAroundThumbnails: typeof import("./package.ts").retitleAroundThumbnails;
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
  ({ retitleAroundThumbnails } = await import("./package.ts"));
  ({ withQualityLog } = await import("../llm/quality-log.ts"));
});

const ctx = {
  topic: "cold showers for 30 days",
  kind: "next" as const,
  brain: { packaging: {}, content: {}, structure: {}, creator: {}, ready: false },
  identity: { refs: [], cards: [] },
};

const packages: PackageDraft[] = [
  { slot: "a", job: "browse", title: "I tried cold showers for 30 days", why: "Names the payoff.", recommended: true },
  { slot: "b", job: "search", title: "Cold shower benefits nobody tells you", why: "Search phrase.", recommended: false },
  { slot: "c", job: "returning", title: "Why it stopped working", why: "For people who tried.", recommended: false },
];
const thumbs = [
  { slot: "a" as const, textOnThumb: "COLD SHOWERS 30 DAYS" },
  { slot: "b" as const, textOnThumb: "COLD SHOWER BENEFITS" },
  { slot: "c" as const, textOnThumb: "I QUIT" },
];

test("no model call when at most one title repeats its thumbnail text", async () => {
  prompts.length = 0;
  const once = [thumbs[0]!, { slot: "b" as const, textOnThumb: "NOBODY SAYS THIS" }, thumbs[2]!];
  assert.equal(await retitleAroundThumbnails(ctx, packages, once), packages);
  assert.equal(prompts.length, 0);
});

test("repeating titles are rewritten; the thumbnail text and the other titles stay", async () => {
  prompts.length = 0;
  answers.push({
    packages: [
      { ...packages[0], title: "What 30 days of freezing water did to my sleep" },
      { ...packages[1], title: "The part of the cold shower hype that is true" },
      { ...packages[2], title: "A different c title the model should not get to set" },
    ],
  });
  const { value, events } = await withQualityLog(() => retitleAroundThumbnails(ctx, packages, thumbs));
  assert.deepEqual(
    value.map((item) => item.title),
    ["What 30 days of freezing water did to my sleep", "The part of the cold shower hype that is true", "Why it stopped working"],
  );
  assert.deepEqual(value.map((item) => item.job), ["browse", "search", "returning"]);
  assert.match(prompts[0]!, /THUMBNAIL TEXT \(fixed[^\n]*\n- slot a: "COLD SHOWERS 30 DAYS"/);
  assert.deepEqual(events.map((event) => event.outcome), ["improved"]);
});

test("a rewrite that still repeats, or a failed call, keeps the first titles", async () => {
  answers.push({ packages });
  const kept = await withQualityLog(() => retitleAroundThumbnails(ctx, packages, thumbs));
  assert.deepEqual(kept.value, packages);
  assert.deepEqual(kept.events.map((event) => event.outcome), ["kept_with_issues"]);

  answers.push(new Error("model down"));
  const failed = await withQualityLog(() => retitleAroundThumbnails(ctx, packages, thumbs));
  assert.deepEqual(failed.value, packages);
  assert.deepEqual(failed.events.map((event) => event.outcome), ["kept_with_issues"]);
});

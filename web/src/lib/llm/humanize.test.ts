import assert from "node:assert/strict";
import test from "node:test";
import { aiTellCount, humanizeJson, humanizeText } from "./humanize.ts";

test("drops sycophantic openers and sign-off closers", () => {
  const out = humanizeText("Great question!\n\nYour hook is slow.\n\nI hope this helps!");
  assert.equal(out, "Your hook is slow.");
});

test("swaps AI vocabulary without touching meaning", () => {
  const out = humanizeText("Let's delve into why you should leverage Shorts in order to grow.");
  assert.equal(out, "Let's dig into why you should use Shorts to grow.");
  assert.equal(aiTellCount(out), 0);
});

test("removed lead-ins leave a capitalised sentence", () => {
  assert.equal(humanizeText("It's worth noting that titles matter."), "Titles matter.");
  assert.equal(humanizeText("- Moreover, post weekly."), "- Post weekly.");
});

test("keeps Markdown structure, tables, numbers and untouched casing", () => {
  const md = "### 📊 Overview\n\n| Metric | Value |\n|---|---|\n| Views | 21,530 |\n\n1. **Pick one niche.** Books + philosophy.";
  assert.equal(humanizeText(md), md);
  assert.equal(humanizeText("iPhone 17 review after a month"), "iPhone 17 review after a month");
});

test("humanizeJson walks prose fields and skips ids and urls", () => {
  const out = humanizeJson({
    answer: "Certainly! Here's the plan.\n\nUtilize your best title.",
    claimIds: ["craft:leverage"],
    sources: [{ url: "https://example.com/leverage" }],
  });
  assert.equal(out.answer, "Use your best title.");
  assert.deepEqual(out.claimIds, ["craft:leverage"]);
  assert.equal(out.sources[0]!.url, "https://example.com/leverage");
});

test("a creator's own phrases survive the swaps and the closer filter", () => {
  const keep = ["at the end of the day", "you've got this"];
  assert.equal(
    humanizeText("At the end of the day, we utilize one number.", keep),
    "At the end of the day, we use one number.",
  );
  assert.equal(humanizeText("Your plan is done.\n\nYou've got this!", keep), "Your plan is done.\n\nYou've got this!");
  // Without the keep list the same text is still cleaned.
  assert.equal(humanizeText("At the end of the day, we utilize one number."), "We use one number.");
  const json = humanizeJson({ fullScript: "At the end of the day, leverage it." }, undefined, keep);
  assert.equal(json.fullScript, "At the end of the day, use it.");
});

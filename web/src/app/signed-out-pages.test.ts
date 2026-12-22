import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

function readPage(path: string) {
  return readFileSync(fileURLToPath(new URL(`./${path}`, import.meta.url)), "utf8");
}

const NAV_PAGES = [
  "account/page.tsx",
  "analytics/page.tsx",
  "identity/page.tsx",
  "library/page.tsx",
  "rescue/page.tsx",
  "settings/page.tsx",
  "tools/page.tsx",
  "tools/[slug]/page.tsx",
  "work/page.tsx",
];

const PROMPT_PAGES = [
  "account/page.tsx",
  "analytics/page.tsx",
  "identity/page.tsx",
  "library/page.tsx",
  "rescue/page.tsx",
  "settings/page.tsx",
  "work/page.tsx",
];

const PRIVATE_VIDEO_PAGES = ["videos/[id]/page.tsx", "videos/[id]/film/page.tsx"];

test("nav pages do not redirect signed-out visitors", () => {
  for (const page of NAV_PAGES) {
    assert.doesNotMatch(readPage(page), /if \(!session\?\.user\?\.id\) redirect\(/, page);
  }
});

test("signed-out nav pages render a sign-in prompt", () => {
  for (const page of PROMPT_PAGES) {
    assert.match(readPage(page), /SignInPrompt/, page);
  }
});

test("per-Video pages stay private signed out", () => {
  for (const page of PRIVATE_VIDEO_PAGES) {
    const source = readPage(page);
    assert.match(source, /if \(!session\?\.user\?\.id\) notFound\(\)/, page);
  }
});

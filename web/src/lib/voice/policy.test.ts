import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { OAUTH_V1_SCOPES, YOUTUBE_FORCE_SSL } from "../youtube/scopes.ts";

test("TV9 OAuth v1 does not request youtube.force-ssl", () => {
  assert.equal(OAUTH_V1_SCOPES.includes(YOUTUBE_FORCE_SSL), false);
  assert.match(OAUTH_V1_SCOPES, /youtube\.readonly/);
  assert.match(OAUTH_V1_SCOPES, /yt-analytics\.readonly/);
});

test("TV8 captionsPull remains a skipped stub", () => {
  const path = fileURLToPath(new URL("../../inngest/functions/jobs.ts", import.meta.url));
  const src = readFileSync(path, "utf8");
  assert.match(src, /skipped:\s*"needs youtube\.force-ssl"/);
  assert.doesNotMatch(src, /captions\.download/);
});

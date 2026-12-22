import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CLIP_GENERATION_ENABLED } from "@/lib/renderers/clip";

const here = dirname(fileURLToPath(import.meta.url));
const webSrc = join(here, "..");

test("MG1 Produce stages never call the live thumbnail renderer; Home package thumbs run after", () => {
  for (const relative of ["videos/produce-runner.ts", "videos/create-cut.ts", "engines/thumbnail.ts"]) {
    const src = readFileSync(join(webSrc, relative), "utf8");
    assert.equal(
      src.includes("renderThumbnailImage"),
      false,
      `${relative} must not call renderThumbnailImage`,
    );
    assert.equal(src.includes("renderThumbnail("), false, `${relative} must not call renderThumbnail directly`);
  }
  // ADR 2026-09-30: the Home package renders thumbnails once, after the last stage is ready.
  const runner = readFileSync(join(webSrc, "videos/produce-runner.ts"), "utf8");
  const hook = runner.indexOf("await renderHomePackageThumbs(");
  assert.ok(hook > runner.indexOf("for (const stage of PRODUCE_STAGES"), "thumbs render after the stage loop");
  assert.equal(runner.split("renderHomePackageThumbs(").length - 1, 1);
  const engine = readFileSync(join(webSrc, "engines/thumbnail.ts"), "utf8");
  assert.match(engine, /Do not generate the image/);
  assert.match(engine, /renderStatus: "deferred"/);
});

test("MG4 clip Generate stays off; face-in-B-roll is not default-on", () => {
  assert.equal(CLIP_GENERATION_ENABLED, false);
  const clipEngine = readFileSync(join(webSrc, "engines/clip.ts"), "utf8");
  assert.match(clipEngine, /"default_off"/);
});

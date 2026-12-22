import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");

test("every credit-spending thumbnail button shows its price first (Best · 4, more with the face)", () => {
  const client = read("./video-workspace-client.tsx");
  // Both the Produce thumbnail card and the Rescue package card carry the priced Best button.
  assert.ok(client.includes("`Best · ${bestPrice}`"), "ThumbGenerateButton");
  assert.ok(client.includes("Best · {bestPrice}"), "PackageThumbUpload");
  assert.equal((client.match(/bestPrice = BEST_THUMB_CREDITS/g) ?? []).length, 2, "defaults to Flare's price");
  assert.match(client, /name="tier"\s+value="best"/);
  assert.match(client, /Not enough credits/);
});

test("the Thumbnail tab asks the best-thumbnail question once and names no model or provider", () => {
  const workspace = read("./video-workspace.tsx");
  assert.match(workspace, /thumbBest\?\.ask \? <BestThumbQuestion/);
  assert.match(workspace, /action=\{setBestThumbDefault\}/);
  for (const file of ["./video-workspace.tsx", "./thumb-card.tsx", "./video-workspace-client.tsx", "./usage-overview.tsx"]) {
    const src = read(file);
    assert.doesNotMatch(src, /Flare|Grok|Muse|GPT Image|OpenAI|Replicate/, file);
  }
});

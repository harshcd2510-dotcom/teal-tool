import assert from "node:assert/strict";
import test from "node:test";
import { isToolSlug, legacyToolRedirect, TOOL_SLUGS } from "./tools.ts";

test("Tools slugs: ideas, research, packaging, script, broll, metadata", () => {
  assert.deepEqual([...TOOL_SLUGS], ["ideas", "research", "packaging", "script", "broll", "metadata"]);
});

test("legacy titles/thumbnails/hooks are not current slugs", () => {
  assert.equal(isToolSlug("titles"), false);
  assert.equal(isToolSlug("thumbnails"), false);
  assert.equal(isToolSlug("hooks"), false);
});

test("legacy tool URLs redirect to locked Tools v1 slugs", () => {
  assert.equal(legacyToolRedirect("titles"), "packaging");
  assert.equal(legacyToolRedirect("thumbnails"), "packaging");
  assert.equal(legacyToolRedirect("hooks"), "script");
  assert.equal(legacyToolRedirect("ideas"), null);
});

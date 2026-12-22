import assert from "node:assert/strict";
import test from "node:test";
import { parseWorkspaceTab, WORKSPACE_TABS } from "./format.ts";

test("workspace tabs are Research → Thumbnail → Script → Edit → Kit → Results", () => {
  assert.deepEqual([...WORKSPACE_TABS], [
    "research",
    "thumbnail",
    "script",
    "edit",
    "kit",
    "results",
  ]);
});

test("legacy tab aliases map to locked package tabs", () => {
  assert.equal(parseWorkspaceTab("cut"), "research");
  assert.equal(parseWorkspaceTab("package"), "thumbnail");
  assert.equal(parseWorkspaceTab("film"), "script");
  assert.equal(parseWorkspaceTab("visuals"), "edit");
  assert.equal(parseWorkspaceTab("publish"), "kit");
  assert.equal(parseWorkspaceTab(undefined), "research");
});

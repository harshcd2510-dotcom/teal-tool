import assert from "node:assert/strict";
import test from "node:test";
import { wouldRestoreAskUndo } from "./ask-undo-restore.ts";

test("wouldRestoreAskUndo requires snapshot data for research, edit, and kit", () => {
  assert.equal(wouldRestoreAskUndo("research", {}), false);
  assert.equal(wouldRestoreAskUndo("research", { pack: { topic: "x" } }), true);
  assert.equal(wouldRestoreAskUndo("edit", {}), false);
  assert.equal(wouldRestoreAskUndo("edit", { plan: { beats: [] } }), true);
  assert.equal(wouldRestoreAskUndo("kit", {}), false);
  assert.equal(wouldRestoreAskUndo("kit", { kit: { chapters: [] } }), true);
});

test("wouldRestoreAskUndo accepts title restore when package and title or kit exist", () => {
  assert.equal(wouldRestoreAskUndo("title", {}), false);
  assert.equal(wouldRestoreAskUndo("title", { title: "New title" }, "pkg-1"), true);
  assert.equal(wouldRestoreAskUndo("title", { packageId: "pkg-1", title: "New title" }), true);
  assert.equal(wouldRestoreAskUndo("title", { kit: { chapters: [] } }), true);
});

test("wouldRestoreAskUndo requires a usable snapshot for script and pack", () => {
  assert.equal(wouldRestoreAskUndo("script", {}), false);
  assert.equal(wouldRestoreAskUndo("script", { sections: [{ id: "s1" }] }), true);
  assert.equal(wouldRestoreAskUndo("pack", {}), false);
  assert.equal(wouldRestoreAskUndo("pack", { packageId: "pkg-1", title: "Old title" }), true);
  assert.equal(wouldRestoreAskUndo("pack", { thumbs: [{ id: "pkg-1" }] }), true);
  assert.equal(wouldRestoreAskUndo("pack", { clips: [{ id: "m1" }] }), true);
  assert.equal(wouldRestoreAskUndo("pack", { kit: { chapters: [] } }), true);
});

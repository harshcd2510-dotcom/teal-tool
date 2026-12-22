import assert from "node:assert/strict";
import test from "node:test";
import { safeStorageFilename } from "./safe-filename.ts";

test("safeStorageFilename strips path segments and unsafe characters", () => {
  assert.equal(safeStorageFilename("../../etc/passwd"), "passwd");
  assert.equal(safeStorageFilename("folder\\notes.txt"), "notes.txt");
  assert.equal(safeStorageFilename("my file (1).pdf"), "my_file_1_.pdf");
});

test("safeStorageFilename rejects dot-only names with fallback", () => {
  assert.equal(safeStorageFilename("..."), "file");
  assert.equal(safeStorageFilename("", "backup"), "backup");
});

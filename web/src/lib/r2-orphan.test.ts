import assert from "node:assert/strict";
import test from "node:test";
import { isOrphanUploadKey } from "./r2.ts";

test("isOrphanUploadKey is true only for a new key the DB does not already point at", () => {
  assert.equal(isOrphanUploadKey("thumbs/v1/p1"), true);
  assert.equal(isOrphanUploadKey("thumbs/v1/p1", null), true);
  assert.equal(isOrphanUploadKey("thumbs/v1/p1", "thumbs/v1/other"), true);
  assert.equal(isOrphanUploadKey("thumbs/v1/p1", "thumbs/v1/p1"), false);
  assert.equal(isOrphanUploadKey("", null), false);
});

test("deletePrefix only accepts one creator's or one Video's prefix", async () => {
  const { isDeletablePrefix } = await import("./r2.ts");
  for (const ok of ["identity/u1/", "voice/u1/", "context/u1/", "thumbs/v1/"]) assert.equal(isDeletablePrefix(ok), true, ok);
  for (const bad of ["", "/", "identity/", "identity/u1", "thumbs/", "other/u1/", "identity/u1/x/", "identity//"]) {
    assert.equal(isDeletablePrefix(bad), false, bad);
  }
});

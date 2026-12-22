import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  PACKAGE_THUMB_MAX_BYTES,
  PACKAGE_THUMB_MAX_MB,
  PACKAGE_THUMB_UPLOAD_BODY_LIMIT,
  packageThumbEmptyCopy,
  packageThumbR2Key,
  packageThumbTooLargeMessage,
  packageThumbView,
} from "./package-thumb-view.ts";

test("package thumbs follow YouTube desktop 50 MB, not the old 5 MB slot", () => {
  assert.equal(PACKAGE_THUMB_MAX_MB, 50);
  assert.equal(PACKAGE_THUMB_MAX_BYTES, 50 * 1024 * 1024);
  assert.equal(PACKAGE_THUMB_MAX_BYTES === 5 * 1024 * 1024, false);
  assert.equal(PACKAGE_THUMB_UPLOAD_BODY_LIMIT, "52mb");
  assert.equal(packageThumbTooLargeMessage(), "Image must be 50 MB or smaller.");
  const nextConfig = readFileSync(new URL("../../../next.config.ts", import.meta.url), "utf8");
  assert.match(nextConfig, /bodySizeLimit:\s*"52mb"/);
  assert.match(nextConfig, /proxyClientMaxBodySize:\s*"52mb"/);
});

test("packageThumbR2Key matches upload and generate path", () => {
  assert.equal(packageThumbR2Key("video-1", "pkg-a", "v1"), "thumbs/video-1/pkg-a/v1");
  assert.notEqual(packageThumbR2Key("video-1", "pkg-a"), packageThumbR2Key("video-1", "pkg-a"), "a fresh key per write");
});

test("packageThumbView prefers presigned URL over empty state", () => {
  const view = packageThumbView({
    thumbUrl: "https://example.com/presigned",
    thumbR2Key: "thumbs/video/pkg",
    identityReady: false,
  });
  assert.deepEqual(view, { kind: "image", url: "https://example.com/presigned" });
});

test("packageThumbEmptyCopy mentions Generate", () => {
  const graphic = packageThumbEmptyCopy(false);
  assert.match(graphic.hint, /Generate/i);

  const faceReady = packageThumbEmptyCopy(true);
  assert.match(faceReady.hint, /Generate/i);
  assert.equal(faceReady.hint.includes("We do not generate"), false);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  captureErrorMessage,
  filmConstraints,
  pickMimeType,
  takeExtension,
  takeFileName,
} from "./film-capture.ts";

test("recorder prefers MP4, then WebM, then the browser default", () => {
  assert.equal(pickMimeType(() => true), "video/mp4;codecs=avc1,mp4a");
  assert.equal(pickMimeType((type) => type.startsWith("video/webm")), "video/webm;codecs=vp9,opus");
  assert.equal(pickMimeType(() => false), "");
});

test("take files are named after the video and numbered", () => {
  assert.equal(takeFileName("My Video: Part 2!", 3, "video/mp4"), "my-video-part-2-take-3.mp4");
  assert.equal(takeFileName("Café déjà vu", 1, "video/webm;codecs=vp9,opus"), "cafe-deja-vu-take-1.webm");
  assert.equal(takeFileName("???", 2, ""), "teal-take-take-2.webm");
  assert.ok(takeFileName("x".repeat(200), 1, "video/mp4").length <= 60 + "-take-1.mp4".length);
  assert.equal(takeExtension("video/mp4;codecs=avc1"), "mp4");
});

test("constraints always ask for camera and mic, pinned to a chosen device", () => {
  const preset = filmConstraints();
  assert.ok(preset.video && preset.audio);
  const chosen = filmConstraints("cam-1", "mic-1");
  assert.deepEqual((chosen.video as MediaTrackConstraints).deviceId, { exact: "cam-1" });
  assert.deepEqual((chosen.audio as MediaTrackConstraints).deviceId, { exact: "mic-1" });
});

test("a blocked camera tells the creator what to do", () => {
  const blocked = Object.assign(new Error("denied"), { name: "NotAllowedError" });
  assert.match(captureErrorMessage(blocked), /Allow both/);
  const busy = Object.assign(new Error("busy"), { name: "NotReadableError" });
  assert.match(captureErrorMessage(busy), /busy/);
  assert.match(captureErrorMessage("??"), /didn't start/);
});

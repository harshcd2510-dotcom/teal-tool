import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDeskInput } from "./desk-input.ts";
import { createRescuePackCore, type RescuePackDependencies } from "./rescue-pack-core.ts";
import type { PackageDraft, ThumbnailDraft } from "../engines/types.ts";

test("normalizeDeskInput cleans inputs and rejects empty forms", () => {
  assert.equal(normalizeDeskInput({ topic: "", notes: "", sourceUrl: "" }), null);
  assert.equal(normalizeDeskInput({ topic: "   ", notes: "  ", sourceUrl: "" }), null);

  const valid = normalizeDeskInput({
    topic: "  How AI Agents Work in 2026  ",
    notes: "  Bullet points here  ",
    sourceUrl: "https://youtube.com/watch?v=123",
  });
  assert.deepEqual(valid, {
    topic: "How AI Agents Work in 2026",
    notes: "Bullet points here",
    sourceUrl: "https://youtube.com/watch?v=123",
  });
});

test("rescue duplicate submission returns existing video without running engines", async () => {
  let engineCalled = false;
  const mockDeps: RescuePackDependencies = {
    repository: {
      findExisting: async () => ({ id: "existing-video-123" }),
      findSource: async () => ({ title: "Existing Video Title" }),
      claim: async () => {
        throw new Error("Should not claim a duplicate video");
      },
      complete: async () => {
        throw new Error("Should not write a duplicate video");
      },
      release: async () => {},
    },
    loadEngineContext: async () => {
      engineCalled = true;
      return {
        brain: { packaging: {}, content: {}, structure: {}, creator: {}, ready: false },
        identity: { refs: [] },
        lessons: [],
        intelligence: { channelId: null, memoryOn: false, claims: [], unknowns: [] },
      };
    },
    packageEngine: async () => {
      engineCalled = true;
      return [] as PackageDraft[];
    },
    thumbnailEngine: async () => {
      engineCalled = true;
      return [] as ThumbnailDraft[];
    },
  };

  const result = await createRescuePackCore(
    {
      channelId: "channel-1",
      userId: "user-1",
      youtubeVideoId: "yt-video-123",
    },
    mockDeps,
  );

  assert.deepEqual(result, {
    videoId: "existing-video-123",
    reused: true,
  });
  assert.equal(engineCalled, false, "Engines must not be called on duplicate rescue submission");
});

test("rescue submission with missing source returns null gracefully", async () => {
  const mockDeps: RescuePackDependencies = {
    repository: {
      findExisting: async () => null,
      findSource: async () => null,
      claim: async () => ({ status: "claimed", videoId: "never-called", claimedAt: new Date() }),
      complete: async () => {},
      release: async () => {},
    },
    loadEngineContext: async () => ({
      brain: { packaging: {}, content: {}, structure: {}, creator: {}, ready: false },
      identity: { refs: [] },
      lessons: [],
      intelligence: { channelId: null, memoryOn: false, claims: [], unknowns: [] },
    }),
    packageEngine: async () => [] as PackageDraft[],
    thumbnailEngine: async () => [] as ThumbnailDraft[],
  };

  const result = await createRescuePackCore(
    {
      channelId: "channel-1",
      userId: "user-1",
      youtubeVideoId: "nonexistent-video",
    },
    mockDeps,
  );

  assert.equal(result, null);
});

test("desk input handles various edge inputs cleanly", () => {
  assert.equal(normalizeDeskInput({ topic: "Only Topic" })?.topic, "Only Topic");
  assert.equal(normalizeDeskInput({ topic: "", sourceUrl: "https://youtu.be/abc" })?.sourceUrl, "https://youtu.be/abc");
  assert.equal(normalizeDeskInput({ topic: "", notes: "Only notes" })?.notes, "Only notes");
});

test("normalizeDeskInput clamps oversized fields to server limits", () => {
  const longTopic = "t".repeat(300);
  const longNotes = "n".repeat(5000);
  const longUrl = "https://example.com/" + "a".repeat(600);
  const result = normalizeDeskInput({ topic: longTopic, notes: longNotes, sourceUrl: longUrl });
  assert.ok(result);
  assert.equal(result!.topic.length, 240);
  assert.equal(result!.notes.length, 4000);
  assert.equal(result!.sourceUrl.length, 500);
});

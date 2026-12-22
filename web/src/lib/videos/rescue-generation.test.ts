import assert from "node:assert/strict";
import test from "node:test";
import type { EngineContext, PackageDraft, ThumbnailDraft } from "../engines/types.ts";
import { buildRescueGeneration } from "./rescue-generation.ts";

const context: EngineContext = {
  topic: "Build a local AI assistant",
  kind: "rescue",
  brain: { packaging: {}, content: {}, structure: {}, creator: {}, ready: false },
  identity: { refs: [] },
  tier: "instant",
};

const packages: PackageDraft[] = [
  {
    slot: "a",
    job: "browse",
    title: "The local AI assistant that actually helps",
    why: "Clear payoff",
    recommended: true,
  },
  {
    slot: "b",
    job: "search",
    title: "How to build a local AI assistant",
    why: "Search intent",
    recommended: false,
  },
  {
    slot: "c",
    job: "returning",
    title: "I rebuilt my AI assistant",
    why: "Creator story",
    recommended: false,
  },
];

const thumbnails: ThumbnailDraft[] = [
  {
    slot: "a",
    promise: "Useful assistant",
    composition: "Graphic only",
    textOnThumb: "LOCAL AI",
    identity: "graphic_only",
    refKeys: [],
    genInstructions: "Spec only",
    renderer: "deferred",
    renderStatus: "deferred",
  },
  {
    slot: "b",
    promise: "Build guide",
    composition: "Graphic only",
    textOnThumb: "BUILD THIS",
    identity: "graphic_only",
    refKeys: [],
    genInstructions: "Spec only",
    renderer: "deferred",
    renderStatus: "deferred",
  },
  {
    slot: "c",
    promise: "Rebuild story",
    composition: "Graphic only",
    textOnThumb: "MY ASSISTANT",
    identity: "graphic_only",
    refKeys: [],
    genInstructions: "Spec only",
    renderer: "deferred",
    renderStatus: "deferred",
  },
];

test("Rescue calls package and thumbnail engines only", async () => {
  const calls: string[] = [];
  const result = await buildRescueGeneration(context, {
    packageEngine: async () => {
      calls.push("package");
      return packages;
    },
    thumbnailEngine: async () => {
      calls.push("thumbnail");
      return thumbnails;
    },
  });

  assert.deepEqual(calls, ["package", "thumbnail"]);
  assert.deepEqual(result, { packages, thumbnails });
});

export { context, packages, thumbnails };

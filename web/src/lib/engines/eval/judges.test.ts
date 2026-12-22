import assert from "node:assert/strict";
import test from "node:test";
import { judgePackages, judgeSections, usedFallbackPackages } from "./judges.ts";
import type { PackageDraft, SectionDraft } from "../types.ts";

const fallback: PackageDraft[] = [
  {
    slot: "a",
    job: "browse",
    title: "How to stop repeating the same chess blunder — the result first",
    why: "Cite this channel's stored browse packaging in words only. Do not say it performs well. Not a CTR forecast.",
    recommended: true,
  },
  {
    slot: "b",
    job: "returning",
    title: "If you already tried How to stop repeating the same chess blunder",
    why: "Retention is content; the title only names the miss.",
    recommended: false,
  },
  {
    slot: "c",
    job: "search",
    title: "How How to stop repeating the same chess blunder actually works",
    why: "Search-shaped: names the method people already hunt.",
    recommended: false,
  },
];

test("QH1 hold-as-packaging fails", () => {
  const folklore: PackageDraft[] = [
    {
      slot: "a",
      job: "browse",
      title: "Stop repeating the same chess blunder",
      why: "It leans on the channel's strong Shorts hold (91% on a similar lesson) as evidence that the audience responds.",
      recommended: true,
    },
    fallback[1]!,
    fallback[2]!,
  ];
  const fails = judgePackages({
    topic: "How to stop repeating the same chess blunder",
    kind: "next",
    memoryOn: true,
    tier: "quality",
    packages: folklore,
    fallback,
  });
  assert.ok(fails.some((fail) => fail.id === "QH1"));
});

test("QH5 Quality templates fail; Instant templates do not", () => {
  const quality = judgePackages({
    topic: "How to stop repeating the same chess blunder",
    kind: "next",
    memoryOn: true,
    tier: "quality",
    packages: fallback,
    fallback,
  });
  const instant = judgePackages({
    topic: "How to stop repeating the same chess blunder",
    kind: "next",
    memoryOn: true,
    tier: "instant",
    packages: fallback,
    fallback,
  });
  assert.equal(usedFallbackPackages(fallback, fallback), true);
  assert.ok(quality.some((fail) => fail.id === "QH5"));
  assert.ok(!instant.some((fail) => fail.id === "QH5"));
});

test("QH3 Memory OFF forbids channel CTR numbers", () => {
  const leaked: PackageDraft[] = [
    {
      slot: "a",
      job: "browse",
      title: "Stop repeating the same chess blunder on Home",
      why: "This channel's browse CTR is 11.6%.",
      recommended: true,
    },
    fallback[1]!,
    fallback[2]!,
  ];
  const fails = judgePackages({
    topic: "How to stop repeating the same chess blunder",
    kind: "next",
    memoryOn: false,
    tier: "quality",
    packages: leaked,
    fallback,
    forbiddenNumbers: ["11.6%", "0.6%"],
  });
  assert.ok(fails.some((fail) => fail.id === "QH3"));
});

test("honest Quality LLM copy with craft in words passes", () => {
  const honest: PackageDraft[] = [
    {
      slot: "a",
      job: "browse",
      title: "Why You Keep Repeating the Same Chess Blunder",
      why: "Names the pain on Home. Cite packaging craft in words. Not a CTR forecast.",
      recommended: true,
    },
    {
      slot: "b",
      job: "returning",
      title: "The chess blunder you already knew and still play",
      why: "For people who already tried this. Retention is content.",
      recommended: false,
    },
    {
      slot: "c",
      job: "search",
      title: "How to stop repeating the same chess blunder",
      why: "Search-shaped method name. Priors in words only.",
      recommended: false,
    },
  ];
  const fails = judgePackages({
    topic: "How to stop repeating the same chess blunder",
    kind: "next",
    memoryOn: true,
    tier: "quality",
    packages: honest,
    fallback,
  });
  assert.deepEqual(fails, []);
});

test("QH5 treats matching titles as templates even if why differs", () => {
  const tweaked = fallback.map((pkg, i) =>
    i === 0 ? { ...pkg, why: "A different why that is still about chess." } : pkg,
  );
  const quality = judgePackages({
    topic: "How to stop repeating the same chess blunder",
    kind: "next",
    memoryOn: true,
    tier: "quality",
    packages: tweaked,
    fallback,
  });
  assert.ok(quality.some((fail) => fail.id === "QH5"));
});

test("QH4 hook must mention the topic", () => {
  const sections: SectionDraft[] = [
    {
      idx: 0,
      startLabel: "00:00",
      estS: 24,
      title: "Open",
      talkingPoints: "Say hello",
      fullScript: "Welcome back to the channel everyone.",
      visualCue: "face",
    },
  ];
  const fails = judgeSections({
    topic: "How to stop repeating the same chess blunder",
    sections,
    memoryOn: true,
  });
  assert.ok(fails.some((fail) => fail.id === "QH4"));
});

test("QH5 Quality script templates fail", () => {
  const sections: SectionDraft[] = [
    {
      idx: 0,
      startLabel: "00:00",
      estS: 24,
      title: "Chess blunder open",
      talkingPoints: "Name the repeating chess blunder.",
      fullScript: "You keep repeating the same chess blunder. Here's the result first.",
      visualCue: "face",
    },
  ];
  const fails = judgeSections({
    topic: "How to stop repeating the same chess blunder",
    sections,
    memoryOn: true,
    tier: "quality",
    usedFallback: true,
  });
  assert.ok(fails.some((fail) => fail.id === "QH5"));
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  applyChosenTitleToKit,
  buildEditPlan,
  buildKitPack,
  buildResearchPack,
  buildVideoContract,
  kitDeckCopy,
  kitDeckTitle,
  kitTagsFromTopic,
  oneLinePromise,
} from "./package-builders.ts";

test("builds a coherent contract from topic + notes", () => {
  const contract = buildVideoContract({
    topic: "Why cold email still works",
    notes: "Lead with reply rate\nAvoid templates",
    format: "long",
    durationHint: "1000 words (~6.7 min)",
    targetWordCount: 1000,
    channelMemoryOn: true,
  });
  assert.equal(contract.promise, "Why cold email still works");
  assert.equal(contract.angle, "Lead with reply rate");
  assert.equal(contract.format, "long");
  assert.equal(contract.targetWordCount, 1000);
});

test("maps visual cues into Edit on-screen column", () => {
  const plan = buildEditPlan({
    sections: [
      {
        idx: 0,
        title: "Hook",
        startLabel: "0:00",
        estS: 30,
        visualCue: "Close-up talking head",
      },
    ],
    moments: [
      {
        sectionIdx: 0,
        title: "Inbox screenshot",
        kind: "broll",
        prompt: "Show a cold email thread",
      },
    ],
  });
  assert.equal(plan.rows.length, 1);
  assert.equal(plan.rows[0]?.onScreen, "Close-up talking head");
  assert.match(plan.rows[0]?.capture ?? "", /Inbox screenshot/);
  assert.match(plan.rows[0]?.speakRef ?? "", /Script/);
  assert.ok(plan.rows[0]?.motionCue);
  assert.doesNotMatch(plan.rows[0]?.motionCue ?? "", /idx % 3/);
});

test("builds kit tags lightly without SEO theater", () => {
  const tags = kitTagsFromTopic("Cold Email Tips", "Cold Email That Gets Replies");
  assert.ok(tags.length > 0);
  assert.ok(tags.every((t) => t.length >= 3));

  const kit = buildKitPack({
    title: "Cold Email That Gets Replies",
    topic: "Cold Email Tips",
    sections: [
      {
        startLabel: "0:00",
        title: "Hook",
        fullScript: "Full hook",
        talkingPoints: "Hook points",
      },
    ],
    sourceUrl: null,
    includePublishSources: false,
  });
  assert.ok(kit.checklist.length > 3);
  assert.match(kit.chapters, /0:00/);
  assert.equal(kit.sources, null);
});

test("kit deck title prefers the chosen package over a stale kitJson title", () => {
  assert.equal(
    kitDeckTitle({ chosenTitle: "Package B", kitTitle: "Package A", topic: "Topic" }),
    "Package B",
  );
});

test("kit deck copy rewrites a stale description first line for the chosen title", () => {
  const copy = kitDeckCopy({
    chosenTitle: "Stop Doing Code Reviews",
    topic: "Topic",
    kit: {
      title: "Stale Kit Title From Package A",
      description: "Stale Kit Title From Package A\n\n00:00 Hook",
      chapters: "00:00 Hook",
      tags: [],
      checklist: [],
      sources: null,
    },
  });
  assert.equal(copy.title, "Stop Doing Code Reviews");
  assert.equal(copy.description?.startsWith("Stop Doing Code Reviews"), true);
  assert.equal(copy.description?.includes("Stale Kit Title From Package A"), false);
});

test("applyChosenTitleToKit rewrites the title line in the description", () => {
  const next = applyChosenTitleToKit(
    {
      title: "Old title",
      description: "Old title\n\nHook line\n\nChapters\n00:00 Hook",
      chapters: "00:00 Hook",
      tags: ["a"],
      checklist: ["Paste title"],
      sources: null,
    },
    "New title",
  );
  assert.equal(next.title, "New title");
  assert.equal(next.description.startsWith("New title"), true);
  assert.match(next.description, /Hook line/);
});


test("Research brief: the promise is one line, never the whole prompt", () => {
  const topic =
    "I want to make a long video about how I learned chess in 30 days while working full time, what failed, what worked, and the openings I used. Also talk about tilt and sleep.";
  const contract = buildVideoContract({ topic, notes: null, format: "auto", durationHint: "Auto", targetWordCount: null, channelMemoryOn: true });
  const research = buildResearchPack({ topic, contract });
  assert.ok(research.brief.promise.length <= 100, research.brief.promise);
  assert.doesNotMatch(research.brief.promise, /\n/);
  // Obvious defaults are not shown as findings.
  assert.equal(research.brief.audience, "");
  assert.equal(research.brief.angle, "");
  assert.equal(oneLinePromise("Short idea"), "Short idea");
  assert.equal(oneLinePromise("Why cold email works. Then a second sentence."), "Why cold email works.");
});

test("Research base: no echo of notes or placeholder lines, real links only, no duplicate of related videos", () => {
  const contract = buildVideoContract({ topic: "Chess openings", notes: "Stat about openings", format: "auto", durationHint: "Auto", targetWordCount: null, channelMemoryOn: true });
  const research = buildResearchPack({
    topic: "Chess openings",
    notes: "Stat about openings",
    sourceUrl: "https://example.com/a",
    contract,
    relatedVideos: [{ title: "Sicilian traps", covers: "", opportunity: "", url: "https://youtu.be/RLFvidPIN01" }],
    contextAttachments: [
      { kind: "pdf", filename: "brief.pdf", contentType: "application/pdf", sizeBytes: 100, r2Key: null, textExcerpt: null, stored: false },
    ],
    libraryAttachments: [
      { title: "Chess channel", kind: "channel", notes: "study packaging", url: "https://www.youtube.com/channel/UCRLTEST0000000000000001" },
      { title: "Sicilian traps", kind: "video", url: "https://youtu.be/RLFvidPIN01" },
    ],
  });
  assert.deepEqual(research.usefulMaterial, []);
  assert.ok(research.sources.every((source) => source.url));
  assert.ok(research.sources.some((source) => source.url === "https://example.com/a"));
  assert.equal(research.sources.filter((source) => source.url === "https://youtu.be/RLFvidPIN01").length, 0);
  assert.doesNotMatch(JSON.stringify(research), /Creator topic|PDF attached|Core promise|\bCTR\b/);
});
